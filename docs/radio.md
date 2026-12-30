# CyberMaster radio link

Hardware checked on 2026-10-19 with the CyberMaster tower on COM8 (Prolific USB-to-serial adapter), an RTL2838/R820T receiver, and the OpenMaster command definitions in `src/brick/protocol.ts`. The serial command was sent through a native Windows serial port during capture; this verifies the wire protocol and tower/brick response, but does not yet verify the browser's Web Serial path.

## Observed RF format

The tower-to-brick transmissions in the IQ capture decode as **inverted on-off keying (OOK, a form of binary ASK)**. Carrier present represents logic `0`; carrier absent or strongly attenuated represents logic `1`. Sampling the envelope at UART bit centers recovers the serial frame as asynchronous **8 data bits, odd parity, one stop bit (8O1)**. This is the same framing OpenMaster uses for the tower's USB serial port, although the measured over-air bit rate is slightly below the nominal serial setting.

The tower's nominal channel is **26.995 MHz** (listed for Tower Unit 2, type 71846, in the [CyberMaster manual](https://www.lego.com/cdn/product-assets/product.bi.core.pdf/4129138.pdf)). The capture's strongest spectral peak appeared about 1.56 kHz below the RTL-SDR's 26.995 MHz center. The receiver was not frequency-calibrated, so use the nominal channel rather than that measured offset when planning a transmitter.

| Transmission | RF interval in `cybermaster-unlock-move.cu8` | Frame length | Best-fit bit rate | UART bit match |
|---|---:|---:|---:|---:|
| Unlock | about 0.228–0.505 s | 60 bytes / 660 bits | about 2,359 baud | 99.7% |
| Lowest-speed forward drive | about 1.603–1.647 s | 10 bytes / 110 bits | about 2,376 baud | 98.2% |
| Motor off | about 1.768–1.812 s | 10 bytes / 110 bits | about 2,376 baud | 98.2% |

The measured rate is in the 2.4 kbaud class. Estimates depend on the RTL-SDR sample-clock calibration and envelope threshold. The first `FE` header byte was read as `FF` at the leading edge of each captured packet; all subsequent bytes matched the serial TX log. Packet durations and bit patterns strongly support the tower putting its framed serial bytes directly onto the RF link using OOK.

## Framing and hardware result

`frame()` in `src/brick/protocol.ts` constructs the USB-side byte stream as:

```text
FE 00 00 FF  (byte, complement) ... (checksum, complement)
```

The RF decode matched this full stream, including the complemented bytes. For the captured test:

- Unlock used opcode `A5` and the existing unlock phrase. The tower returned the valid reply `Just a bit off the block!` over COM8.
- Drive sent `41 99`, corresponding to the lowest nonzero forward speed on both drive motors. It was followed 150 ms later by motor-off command `21 47` for all motors.
- The serial log contains acknowledgements for the drive and stop commands. The brick-to-tower RF reply was too weak in this receiver capture to decode independently.

The RTL-SDR is receive-only. A replacement transmitter would need to produce the nominal 26.995 MHz carrier and reproduce the inverted OOK/8O1 framing and packet timing. Calibrate carrier frequency and validate the reply path with the original tower before relying on a replacement.

## Replacement hardware

There are three practical levels, depending on whether the goal is a quick prototype or a fully independent tower:

1. **USB prototype: HackRF One.** It covers 26.995 MHz and can transmit or receive from a USB-connected computer; its half-duplex operation is suitable for trying a command followed by a reply window. Software must generate the measured OOK waveform and switch to receive for the brick response. Add a 27 MHz band-pass/low-pass filter and a suitable antenna for any over-the-air test. The HackRF is an SDR development tool, not a finished compliant tower.
2. **Standalone controller: Raspberry Pi Pico (RP2040) plus RF board.** The Pico can provide USB CDC serial while connected to OpenMaster, then run autonomously from flashed firmware. Its PIO is well suited to deterministic 8O1 timing around 2.4 kbaud. It cannot drive a 27 MHz antenna directly: add a stable 26.995 MHz RF source, a transistor/FET carrier keying stage, filtering and matching, and an RF receive path (for example, a tuned 27 MHz receiver with an OOK/envelope output). Implement transmit/receive turnaround and the reply protocol. A GPIO should only control a designed RF stage, never serve as the antenna output.
3. **Lowest RF risk: retain the original tower RF board.** A Pico or USB microcontroller can bridge OpenMaster's serial interface to the tower's existing RF electronics, if the board's logic-level interface can be identified. This avoids recreating its tuned transmitter and weak reply receiver.

For a useful minimum bench setup, start with a Pico, a USB cable, and a logic-level interface to the original tower; validate the serial framing and command behavior first. For a genuinely new radio board, budget for both a calibrated transmitter and receiver, a 27 MHz filter/matching network, and an antenna, not just the Pico. The original captures establish the modulation and timing but do not yet specify RF output power, deviation/occupied bandwidth, antenna matching, or a decoded brick-to-tower reply waveform; those need further measurement before a custom RF design can be considered compatible.

### Frequency use

The captured tower uses the nominal 26.995 MHz channel. Do not assume that copying the frequency makes a homemade transmitter automatically licence-exempt: Dutch RDI rules make licence-free use conditional on the frequency and equipment conditions. Check the current [RDI licence-free frequency conditions](https://www.rdi.nl/onderwerpen/consumenten/vergunningvrij-frequentiegebruik) or ask RDI before radiating. For initial development, use a shielded setup or a properly rated dummy load and attenuation rather than an antenna.

## Capture artifacts

The IQ data is unsigned 8-bit complex I/Q, interleaved I then Q, at 1.024 MS/s. Captures and derived logs are in the Codex task output folder `outputs/radio-capture/` for the 2026-10-19 capture task. The key files are:

- `cybermaster-unlock-move.cu8` — IQ containing unlock, drive, and stop.
- `unlock-move-serial.txt` — raw COM8 TX/RX bytes and timestamps.
- `unlock-move-envelope-1ms.csv` — signal magnitude envelope.
- `decoded-frame-summary.csv` — expected and recovered frame bytes with fit scores.
- `iq-analysis.md` — detailed capture and analysis notes.
