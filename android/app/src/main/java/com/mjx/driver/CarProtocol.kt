package com.mjx.driver

import java.util.UUID

/**
 * TCHH1 / HH-CAR(BLE) 5-byte GATT protocol: [0x54, 0x43, opcode, param, sum8].
 */
object CarProtocol {
    val SERVICE_UUID: UUID = UUID.fromString("0000ae30-0000-1000-8000-00805f9b34fb")
    val WRITE_UUID: UUID = UUID.fromString("0000ae01-0000-1000-8000-00805f9b34fb")
    val NOTIFY_UUID: UUID = UUID.fromString("0000ae02-0000-1000-8000-00805f9b34fb")

    private const val HEAD_0: Byte = 0x54
    private const val HEAD_1: Byte = 0x43

    private const val OP_RUN: Byte = 0x10
    private const val OP_SPEED: Byte = 0x20
    private const val OP_SWING: Byte = 0x30
    private const val OP_PARK: Byte = 0x40
    private const val OP_MUSIC: Byte = 0x51
    private const val OP_VOLUME: Byte = 0x52
    private const val OP_HORN: Byte = 0x53
    private const val OP_LIGHT: Byte = 0x60
    private const val OP_STATUS: Byte = 0xE0.toByte()

    fun frame(opcode: Byte, param: Byte): ByteArray {
        val sum = ((HEAD_0.toInt() and 0xFF) +
            (HEAD_1.toInt() and 0xFF) +
            (opcode.toInt() and 0xFF) +
            (param.toInt() and 0xFF)) and 0xFF
        return byteArrayOf(HEAD_0, HEAD_1, opcode, param, sum.toByte())
    }

    val STOP = frame(OP_RUN, 0x00)
    val FORWARD = frame(OP_RUN, 0x10)
    val BACKWARD = frame(OP_RUN, 0x20)
    val LEFT = frame(OP_RUN, 0x01)
    val RIGHT = frame(OP_RUN, 0x02)
    val LF = frame(OP_RUN, 0x11)
    val RF = frame(OP_RUN, 0x12)
    val LB = frame(OP_RUN, 0x21)
    val RB = frame(OP_RUN, 0x22)

    val SPEED_1 = frame(OP_SPEED, 0x00)
    val SPEED_2 = frame(OP_SPEED, 0x01)
    val SPEED_3 = frame(OP_SPEED, 0x02)

    val PARK_OFF = frame(OP_PARK, 0x00)
    val PARK_ON = frame(OP_PARK, 0x01)

    val SWING_OFF = frame(OP_SWING, 0x00)
    val SWING_ON = frame(OP_SWING, 0x01)

    val HORN = frame(OP_HORN, 0x01)
    val LIGHT_OFF = frame(OP_LIGHT, 0x00)
    val LIGHT_ON = frame(OP_LIGHT, 0x01)
    val LIGHT_FLASH = frame(OP_LIGHT, 0x02)

    val MUSIC_ON = frame(OP_MUSIC, 0x00)
    val MUSIC_OFF = frame(OP_MUSIC, 0x01)
    val MUSIC_PREV = frame(OP_MUSIC, 0x02)
    val MUSIC_NEXT = frame(OP_MUSIC, 0x03)
    val VOL_SUB = frame(OP_VOLUME, 0x80.toByte())
    val VOL_ADD = frame(OP_VOLUME, 0x81.toByte())
    val STATUS = frame(OP_STATUS, 0x01)
}
