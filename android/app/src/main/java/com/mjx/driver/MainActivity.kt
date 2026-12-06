package com.mjx.driver

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {
    private lateinit var controller: BleCarController
    private lateinit var statusText: TextView
    private lateinit var steerHudText: TextView
    private lateinit var gearIndicator: TextView
    private lateinit var roadTrackView: RoadTrackView
    private lateinit var steeringWheelView: SteeringWheelView
    private lateinit var connectBtn: Button
    private lateinit var disconnectBtn: Button

    private var lightMode = 0
    private var swingOn = false
    private var musicOn = false
    private var parkOn = false
    private var throttle = 0
    private var steer = 0
    private val scannedDevices = mutableListOf<ScannedBleDevice>()
    private var deviceAdapter: ArrayAdapter<String>? = null
    private var pickerDialog: AlertDialog? = null

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (grants.values.all { it }) {
            openDevicePicker()
        } else {
            statusText.text = "Bluetooth permission denied"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.statusText)
        steerHudText = findViewById(R.id.steerHudText)
        gearIndicator = findViewById(R.id.gearIndicator)
        roadTrackView = findViewById(R.id.roadTrackView)
        steeringWheelView = findViewById(R.id.steeringWheelView)
        connectBtn = findViewById(R.id.connectBtn)
        disconnectBtn = findViewById(R.id.disconnectBtn)

        controller = BleCarController(
            context = this,
            onStatus = { msg -> statusText.text = msg },
            onConnectedChange = { connected ->
                connectBtn.isEnabled = !connected
                disconnectBtn.isEnabled = connected
            },
            onDevicesUpdated = { list ->
                scannedDevices.clear()
                scannedDevices.addAll(list)
                deviceAdapter?.let { ad ->
                    ad.clear()
                    if (list.isEmpty()) {
                        ad.add("Scanning for BLE devices...")
                    } else {
                        ad.addAll(list.map { "${it.name} (${it.address})  ${it.rssi} dBm" })
                    }
                    ad.notifyDataSetChanged()
                }
            }
        )

        connectBtn.setOnClickListener { ensurePermissionsAndConnect() }
        disconnectBtn.setOnClickListener { controller.disconnect() }

        steeringWheelView.onSteerChanged = { angleDeg, steerDir ->
            steerHudText.text = "${angleDeg.toInt()}°"
            roadTrackView.steerAngle = angleDeg
            if (steerDir != steer) {
                steer = steerDir
                syncDrive()
            }
        }

        bindPedal(R.id.fwdBtn, 1)
        bindPedal(R.id.revBtn, -1)

        findViewById<Button>(R.id.stopBtn).setOnClickListener {
            throttle = 0
            steer = 0
            roadTrackView.throttle = 0
            controller.stopRepeat()
            controller.sendOnce(CarProtocol.STOP)
            gearIndicator.text = if (parkOn) "GEAR: P" else "GEAR: N"
        }

        findViewById<Button>(R.id.speed1Btn).setOnClickListener {
            roadTrackView.speedLevel = 1
            controller.sendOnce(CarProtocol.SPEED_1)
        }
        findViewById<Button>(R.id.speed2Btn).setOnClickListener {
            roadTrackView.speedLevel = 2
            controller.sendOnce(CarProtocol.SPEED_2)
        }
        findViewById<Button>(R.id.speed3Btn).setOnClickListener {
            roadTrackView.speedLevel = 3
            controller.sendOnce(CarProtocol.SPEED_3)
        }

        findViewById<Button>(R.id.hornBtn).setOnClickListener { controller.sendOnce(CarProtocol.HORN) }

        val lightBtn = findViewById<Button>(R.id.lightBtn)
        lightBtn.setOnClickListener {
            lightMode = (lightMode + 1) % 3
            roadTrackView.lightMode = lightMode
            val cmd = when (lightMode) {
                1 -> { lightBtn.text = "Light: On"; CarProtocol.LIGHT_ON }
                2 -> { lightBtn.text = "Light: Flash"; CarProtocol.LIGHT_FLASH }
                else -> { lightBtn.text = "Light: Off"; CarProtocol.LIGHT_OFF }
            }
            controller.sendOnce(cmd)
        }

        findViewById<Button>(R.id.swingBtn).setOnClickListener {
            swingOn = !swingOn
            controller.sendOnce(if (swingOn) CarProtocol.SWING_ON else CarProtocol.SWING_OFF)
        }

        val parkBtn = findViewById<Button>(R.id.parkBtn)
        parkBtn.setOnClickListener {
            parkOn = !parkOn
            parkBtn.text = if (parkOn) "P: On" else "P: Off"
            controller.sendOnce(if (parkOn) CarProtocol.PARK_ON else CarProtocol.PARK_OFF)
            syncDrive()
        }

        val musicBtn = findViewById<Button>(R.id.musicBtn)
        musicBtn.setOnClickListener {
            musicOn = !musicOn
            musicBtn.text = if (musicOn) "Music: On" else "Music"
            controller.sendOnce(if (musicOn) CarProtocol.MUSIC_ON else CarProtocol.MUSIC_OFF)
        }
        findViewById<Button>(R.id.prevBtn).setOnClickListener { controller.sendOnce(CarProtocol.MUSIC_PREV) }
        findViewById<Button>(R.id.nextBtn).setOnClickListener { controller.sendOnce(CarProtocol.MUSIC_NEXT) }
        findViewById<Button>(R.id.volDownBtn).setOnClickListener { controller.sendOnce(CarProtocol.VOL_SUB) }
        findViewById<Button>(R.id.volUpBtn).setOnClickListener { controller.sendOnce(CarProtocol.VOL_ADD) }
    }

    private fun syncDrive() {
        roadTrackView.throttle = throttle
        val (label, cmd) = when {
            throttle > 0 && steer < 0 -> "D-L" to CarProtocol.LF
            throttle > 0 && steer > 0 -> "D-R" to CarProtocol.RF
            throttle > 0 -> "D" to CarProtocol.FORWARD
            throttle < 0 && steer < 0 -> "R-L" to CarProtocol.LB
            throttle < 0 && steer > 0 -> "R-R" to CarProtocol.RB
            throttle < 0 -> "R" to CarProtocol.BACKWARD
            steer < 0 -> "L" to CarProtocol.LEFT
            steer > 0 -> "R" to CarProtocol.RIGHT
            else -> "N" to CarProtocol.STOP
        }
        gearIndicator.text = if (parkOn) "GEAR: P" else "GEAR: $label"
        if (throttle == 0 && steer == 0) {
            controller.stopRepeat()
            controller.sendOnce(CarProtocol.STOP)
        } else {
            controller.startRepeat(cmd)
        }
    }

    private fun bindPedal(viewId: Int, dir: Int) {
        val btn = findViewById<Button>(viewId)
        btn.setOnTouchListener { _, ev ->
            when (ev.action) {
                MotionEvent.ACTION_DOWN -> {
                    throttle = dir
                    syncDrive()
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (throttle == dir) {
                        throttle = 0
                        syncDrive()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun openDevicePicker() {
        val adapter = ArrayAdapter<String>(this, android.R.layout.simple_list_item_1).apply {
            add("Scanning for BLE devices...")
        }
        deviceAdapter = adapter
        pickerDialog?.dismiss()
        pickerDialog = AlertDialog.Builder(this)
            .setTitle("Select Car Bluetooth")
            .setAdapter(adapter) { _, which ->
                val target = scannedDevices.getOrNull(which) ?: return@setAdapter
                controller.connectToDevice(target)
            }
            .setNegativeButton("Cancel") { _, _ -> controller.stopScan() }
            .setOnDismissListener { controller.stopScan() }
            .show()
        controller.startScan()
    }

    private fun ensurePermissionsAndConnect() {
        val needed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        val missing = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            openDevicePicker()
        } else {
            permLauncher.launch(missing.toTypedArray())
        }
    }

    override fun onDestroy() {
        controller.disconnect()
        super.onDestroy()
    }
}
