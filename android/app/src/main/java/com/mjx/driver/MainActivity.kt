package com.mjx.driver

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var controller: BleCarController
    private lateinit var webView: WebView
    private var lastStatus = "Disconnected"
    private var isConnected = false
    private val scannedDevices = mutableListOf<ScannedBleDevice>()
    private var deviceAdapter: ArrayAdapter<String>? = null
    private var pickerDialog: AlertDialog? = null

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (grants.values.all { it }) {
            ensureBluetoothEnabledThenPick()
        } else {
            pushBleState(false, "Bluetooth permission denied")
        }
    }

    private val btEnableLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && controller.isBluetoothEnabled()) {
            openDevicePicker()
        } else {
            pushBleState(false, "Bluetooth is off")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        webView = WebView(this).apply {
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = true
            @Suppress("DEPRECATION")
            settings.allowFileAccessFromFileURLs = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            webViewClient = WebViewClient()
            addJavascriptInterface(AndroidBleBridge(), "AndroidBle")
        }
        setContentView(webView)

        controller = BleCarController(
            context = this,
            onStatus = { msg ->
                lastStatus = msg
                pushBleState(isConnected, msg)
            },
            onConnectedChange = { connected ->
                isConnected = connected
                pushBleState(connected, lastStatus)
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

        webView.loadUrl("file:///android_asset/web/index.html")
    }

    private fun pushBleState(connected: Boolean, msg: String) {
        val safeMsg = JSONObject.quote(msg)
        runOnUiThread {
            webView.evaluateJavascript("window.onAndroidBleState && window.onAndroidBleState($connected, $safeMsg);", null)
        }
    }

    inner class AndroidBleBridge {
        @JavascriptInterface
        fun connect() {
            runOnUiThread { ensurePermissionsAndConnect() }
        }

        @JavascriptInterface
        fun disconnect() {
            runOnUiThread { controller.disconnect() }
        }

        @JavascriptInterface
        fun sendBytes(csv: String) {
            val parts = csv.split(',').mapNotNull { it.trim().toIntOrNull()?.toByte() }.toByteArray()
            if (parts.isNotEmpty()) {
                controller.sendOnce(parts)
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
            ensureBluetoothEnabledThenPick()
        } else {
            permLauncher.launch(missing.toTypedArray())
        }
    }

    private fun ensureBluetoothEnabledThenPick() {
        if (!controller.hasBluetoothHardware()) {
            pushBleState(false, "Bluetooth not supported")
            return
        }
        if (controller.isBluetoothEnabled()) {
            openDevicePicker()
        } else {
            pushBleState(false, "Turning on Bluetooth...")
            btEnableLauncher.launch(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
        }
    }

    override fun onDestroy() {
        controller.disconnect()
        super.onDestroy()
    }
}
