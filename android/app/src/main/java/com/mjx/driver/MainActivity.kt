package com.mjx.driver

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.widget.Button
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {
    private lateinit var controller: BleCarController
    private lateinit var statusText: TextView
    private lateinit var connectBtn: Button
    private lateinit var disconnectBtn: Button

    private var lightMode = 0 // 0=off, 1=on, 2=flash
    private var swingOn = false
    private var musicOn = false
    private var parkOn = false

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (grants.values.all { it }) {
            controller.startScanAndConnect()
        } else {
            statusText.text = "Bluetooth permission denied"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.statusText)
        connectBtn = findViewById(R.id.connectBtn)
        disconnectBtn = findViewById(R.id.disconnectBtn)

        controller = BleCarController(
            context = this,
            onStatus = { msg -> statusText.text = msg },
            onConnectedChange = { connected ->
                connectBtn.isEnabled = !connected
                disconnectBtn.isEnabled = connected
            }
        )

        connectBtn.setOnClickListener { ensurePermissionsAndConnect() }
        disconnectBtn.setOnClickListener { controller.disconnect() }

        bindHold(R.id.fwdBtn, CarProtocol.FORWARD)
        bindHold(R.id.revBtn, CarProtocol.BACKWARD)
        bindHold(R.id.leftBtn, CarProtocol.LEFT)
        bindHold(R.id.rightBtn, CarProtocol.RIGHT)

        findViewById<Button>(R.id.stopBtn).setOnClickListener {
            controller.stopRepeat()
            controller.sendOnce(CarProtocol.STOP)
        }
        findViewById<Button>(R.id.speed1Btn).setOnClickListener { controller.sendOnce(CarProtocol.SPEED_1) }
        findViewById<Button>(R.id.speed2Btn).setOnClickListener { controller.sendOnce(CarProtocol.SPEED_2) }
        findViewById<Button>(R.id.speed3Btn).setOnClickListener { controller.sendOnce(CarProtocol.SPEED_3) }
        findViewById<Button>(R.id.hornBtn).setOnClickListener { controller.sendOnce(CarProtocol.HORN) }
        val lightBtn = findViewById<Button>(R.id.lightBtn)
        lightBtn.setOnClickListener {
            lightMode = (lightMode + 1) % 3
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
            parkBtn.text = if (parkOn) "Park: On" else "Park: Off"
            controller.sendOnce(if (parkOn) CarProtocol.PARK_ON else CarProtocol.PARK_OFF)
        }
        val musicBtn = findViewById<Button>(R.id.musicBtn)
        musicBtn.setOnClickListener {
            musicOn = !musicOn
            musicBtn.text = if (musicOn) "Music: On" else "Music: Off"
            controller.sendOnce(if (musicOn) CarProtocol.MUSIC_ON else CarProtocol.MUSIC_OFF)
        }
        findViewById<Button>(R.id.prevBtn).setOnClickListener { controller.sendOnce(CarProtocol.MUSIC_PREV) }
        findViewById<Button>(R.id.nextBtn).setOnClickListener { controller.sendOnce(CarProtocol.MUSIC_NEXT) }
        findViewById<Button>(R.id.volDownBtn).setOnClickListener { controller.sendOnce(CarProtocol.VOL_SUB) }
        findViewById<Button>(R.id.volUpBtn).setOnClickListener { controller.sendOnce(CarProtocol.VOL_ADD) }
    }

    private fun bindHold(viewId: Int, cmd: ByteArray) {
        val btn = findViewById<Button>(viewId)
        btn.setOnTouchListener { _, ev ->
            when (ev.action) {
                MotionEvent.ACTION_DOWN -> {
                    controller.startRepeat(cmd)
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    controller.stopRepeat()
                    controller.sendOnce(CarProtocol.STOP)
                    true
                }
                else -> false
            }
        }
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
            controller.startScanAndConnect()
        } else {
            permLauncher.launch(missing.toTypedArray())
        }
    }

    override fun onDestroy() {
        controller.disconnect()
        super.onDestroy()
    }
}
