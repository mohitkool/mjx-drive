package com.mjx.driver

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.UUID

@SuppressLint("MissingPermission")
class BleCarController(
    private val context: Context,
    private val onStatus: (String) -> Unit,
    private val onConnectedChange: (Boolean) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val adapter: BluetoothAdapter? = manager.adapter

    private var scanner: BluetoothLeScanner? = null
    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private var scanning = false
    private var repeatRunnable: Runnable? = null

    fun startScanAndConnect() {
        val bt = adapter
        if (bt == null || !bt.isEnabled) {
            onStatus("Enable Bluetooth first")
            return
        }
        stopScan()
        scanner = bt.bluetoothLeScanner
        scanning = true
        onStatus("Scanning for HH-CAR(BLE)...")
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        scanner?.startScan(null, settings, scanCallback)
        mainHandler.postDelayed({
            if (scanning) {
                stopScan()
                onStatus("Car not found. Power on car and retry.")
            }
        }, 12000)
    }

    fun disconnect() {
        stopRepeat()
        stopScan()
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        writeChar = null
        onConnectedChange(false)
        onStatus("Disconnected")
    }

    fun sendOnce(bytes: ByteArray) {
        val g = gatt ?: return
        val ch = writeChar ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, bytes, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE)
        } else {
            @Suppress("DEPRECATION")
            ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            @Suppress("DEPRECATION")
            ch.value = bytes
            @Suppress("DEPRECATION")
            g.writeCharacteristic(ch)
        }
    }

    fun startRepeat(bytes: ByteArray, intervalMs: Long = 100L) {
        stopRepeat()
        val task = object : Runnable {
            override fun run() {
                sendOnce(bytes)
                mainHandler.postDelayed(this, intervalMs)
            }
        }
        repeatRunnable = task
        mainHandler.post(task)
    }

    fun stopRepeat() {
        repeatRunnable?.let { mainHandler.removeCallbacks(it) }
        repeatRunnable = null
    }

    private fun stopScan() {
        if (scanning) {
            scanning = false
            scanner?.stopScan(scanCallback)
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val name = result.device.name ?: return
            if (name.startsWith("HH-CAR", ignoreCase = true) || name.startsWith("HH", ignoreCase = true)) {
                stopScan()
                onStatus("Connecting to $name...")
                gatt = result.device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
            }
        }
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                mainHandler.post { onStatus("Discovering services...") }
                g.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                mainHandler.post {
                    stopRepeat()
                    writeChar = null
                    onConnectedChange(false)
                    onStatus("Disconnected")
                }
                g.close()
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val svc = g.getService(CarProtocol.SERVICE_UUID)
            val ch = svc?.getCharacteristic(CarProtocol.WRITE_UUID)
            writeChar = ch
            val notifyCh = svc?.getCharacteristic(CarProtocol.NOTIFY_UUID)
            if (notifyCh != null) {
                g.setCharacteristicNotification(notifyCh, true)
                val cccd = notifyCh.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"))
                if (cccd != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    } else {
                        @Suppress("DEPRECATION")
                        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        @Suppress("DEPRECATION")
                        g.writeDescriptor(cccd)
                    }
                }
            }
            mainHandler.post {
                if (ch != null) {
                    onConnectedChange(true)
                    onStatus("Connected (ae01 ready)")
                    sendOnce(CarProtocol.PARK_OFF)
                } else {
                    onConnectedChange(false)
                    onStatus("ae01 characteristic not found")
                }
            }
        }
    }
}
