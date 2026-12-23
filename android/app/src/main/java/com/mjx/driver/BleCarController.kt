package com.mjx.driver

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.UUID

data class ScannedBleDevice(
    val device: BluetoothDevice,
    val name: String,
    val address: String,
    val rssi: Int
)

@SuppressLint("MissingPermission")
class BleCarController(
    private val context: Context,
    private val onStatus: (String) -> Unit,
    private val onConnectedChange: (Boolean) -> Unit,
    private val onDevicesUpdated: (List<ScannedBleDevice>) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val adapter: BluetoothAdapter? = manager.adapter

    private var scanner: BluetoothLeScanner? = null
    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private var scanning = false
    private var repeatRunnable: Runnable? = null
    private var writeDraining = false
    private var cccdPending = false
    private val writeQueue = ArrayDeque<ByteArray>()
    private val foundMap = LinkedHashMap<String, ScannedBleDevice>()

    fun hasBluetoothHardware(): Boolean = adapter != null

    fun isBluetoothEnabled(): Boolean = adapter?.isEnabled == true

    fun startScan() {
        val bt = adapter
        if (bt == null || !bt.isEnabled) {
            onStatus("Enable Bluetooth first")
            return
        }
        stopScan()
        foundMap.clear()
        onDevicesUpdated(emptyList())
        scanner = bt.bluetoothLeScanner
        scanning = true
        onStatus("Scanning BLE devices...")
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        scanner?.startScan(null, settings, scanCallback)
        mainHandler.postDelayed({
            if (scanning) stopScan()
        }, 10000)
    }

    fun stopScan() {
        if (scanning) {
            scanning = false
            scanner?.stopScan(scanCallback)
        }
    }

    fun connectToDevice(target: ScannedBleDevice) {
        stopScan()
        gatt?.disconnect()
        gatt?.close()
        onStatus("Connecting to ${target.name}...")
        gatt = target.device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }

    fun disconnect() {
        stopRepeat()
        stopScan()
        writeQueue.clear()
        writeDraining = false
        cccdPending = false
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        writeChar = null
        onConnectedChange(false)
        onStatus("Disconnected")
    }

    fun sendOnce(bytes: ByteArray) {
        if (gatt == null || writeChar == null) return
        mainHandler.post {
            if (writeQueue.size >= 16) writeQueue.removeFirst()
            writeQueue.addLast(bytes)
            drainWriteQueue()
        }
    }

    private fun drainWriteQueue() {
        if (writeDraining || cccdPending) return
        val g = gatt ?: run { writeQueue.clear(); return }
        val ch = writeChar ?: run { writeQueue.clear(); return }
        val next = writeQueue.removeFirstOrNull() ?: return
        writeDraining = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(ch, next, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE)
        } else {
            @Suppress("DEPRECATION")
            ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            @Suppress("DEPRECATION")
            ch.value = next
            @Suppress("DEPRECATION")
            g.writeCharacteristic(ch)
        }
        mainHandler.postDelayed({
            writeDraining = false
            drainWriteQueue()
        }, 45L)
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

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val rawName = result.device.name ?: result.scanRecord?.deviceName ?: "Unknown BLE"
            val addr = result.device.address ?: return
            foundMap[addr] = ScannedBleDevice(result.device, rawName, addr, result.rssi)
            mainHandler.post {
                onDevicesUpdated(foundMap.values.sortedByDescending {
                    it.name.startsWith("HH", ignoreCase = true)
                })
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
                    cccdPending = true
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    } else {
                        @Suppress("DEPRECATION")
                        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        @Suppress("DEPRECATION")
                        g.writeDescriptor(cccd)
                    }
                    mainHandler.postDelayed({
                        if (cccdPending) {
                            cccdPending = false
                            drainWriteQueue()
                        }
                    }, 500L)
                }
            }
            mainHandler.post {
                if (ch != null) {
                    onConnectedChange(true)
                    onStatus("Connected (ae01 ready)")
                } else {
                    onConnectedChange(false)
                    onStatus("ae01 characteristic not found")
                }
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            mainHandler.post {
                cccdPending = false
                drainWriteQueue()
            }
        }
    }
}
