#[cfg(target_os = "windows")]
mod mouse_hook;

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use sysinfo::{Networks, System};
use tauri::Manager;
use tauri_plugin_wallpaper::WallpaperExt;

struct NetworkSpeedTracker {
    networks: Networks,
    last_check: Instant,
}

static NET_TRACKER: Mutex<Option<NetworkSpeedTracker>> = Mutex::new(None);
static AUDIO_VISUALIZER_LEVELS: Mutex<[f32; 12]> = Mutex::new([0.0; 12]);
static AUDIO_VISUALIZER_RUNNING: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static AUDIO_VISUALIZER_THREAD: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);

#[tauri::command]
fn get_audio_visualizer_levels() -> [f32; 12] {
    AUDIO_VISUALIZER_LEVELS
        .lock()
        .map(|levels| *levels)
        .unwrap_or([0.0; 12])
}

#[tauri::command]
fn set_audio_visualizer_active(active: bool) {
    #[cfg(target_os = "windows")]
    set_windows_audio_visualizer_active(active);

    #[cfg(not(target_os = "windows"))]
    let _ = active;
}

#[cfg(target_os = "windows")]
fn set_windows_audio_visualizer_active(active: bool) {
    let Ok(mut worker) = AUDIO_VISUALIZER_THREAD.lock() else {
        return;
    };

    if active {
        if let Some(thread) = worker.take() {
            if !thread.is_finished() {
                *worker = Some(thread);
                return;
            }
            let _ = thread.join();
        }
        AUDIO_VISUALIZER_RUNNING.store(true, Ordering::SeqCst);
        *worker = Some(std::thread::spawn(run_audio_visualizer));
    } else {
        AUDIO_VISUALIZER_RUNNING.store(false, Ordering::SeqCst);
        if let Some(thread) = worker.take() {
            thread.thread().unpark();
            let _ = thread.join();
        }
        if let Ok(mut levels) = AUDIO_VISUALIZER_LEVELS.lock() {
            *levels = [0.0; 12];
        }
    }
}

#[cfg(target_os = "windows")]
fn run_audio_visualizer() {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    unsafe {
        let com_initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        while AUDIO_VISUALIZER_RUNNING.load(Ordering::Relaxed) {
            let _ = capture_audio_session();
            if let Ok(mut levels) = AUDIO_VISUALIZER_LEVELS.lock() {
                *levels = [0.0; 12];
            }
            if AUDIO_VISUALIZER_RUNNING.load(Ordering::Relaxed) {
                std::thread::park_timeout(std::time::Duration::from_secs(1));
            }
        }
        if com_initialized {
            CoUninitialize();
        }
    }
}

#[cfg(target_os = "windows")]
fn capture_audio_session() -> Result<(), ()> {
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL};

    unsafe {
        struct CaptureSession {
            audio: IAudioClient,
            capture: IAudioCaptureClient,
            enumerator: IMMDeviceEnumerator,
            endpoint_key: Vec<u16>,
            channels: u16,
            bits: u16,
            block_align: u16,
            sample_rate: u32,
        }

        let setup = || -> windows::core::Result<CaptureSession> {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let endpoint_id = device.GetId()?;
            let endpoint_key = endpoint_id.as_wide().to_vec();
            CoTaskMemFree(Some(endpoint_id.0.cast()));
            let audio: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = audio.GetMixFormat()?;
            let (tag, channels, bits, block_align, rate) = (
                std::ptr::addr_of!((*format).wFormatTag).read_unaligned(),
                std::ptr::addr_of!((*format).nChannels).read_unaligned(),
                std::ptr::addr_of!((*format).wBitsPerSample).read_unaligned(),
                std::ptr::addr_of!((*format).nBlockAlign).read_unaligned(),
                std::ptr::addr_of!((*format).nSamplesPerSec).read_unaligned(),
            );
            let subtype = if tag == 0xfffe {
                std::ptr::addr_of!((*(format.cast::<WAVEFORMATEXTENSIBLE>())).SubFormat)
                    .read_unaligned()
                    .data1
            } else {
                u32::from(tag)
            };
            if !matches!((subtype, bits), (3, 32) | (1, 16))
                || channels == 0
                || block_align == 0
                || rate == 0
            {
                CoTaskMemFree(Some(format.cast()));
                return Err(windows::core::Error::from_win32());
            }
            let initialized = audio.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                1_000_000,
                0,
                format,
                None,
            );
            CoTaskMemFree(Some(format.cast()));
            initialized?;
            let capture: IAudioCaptureClient = audio.GetService()?;
            audio.Start()?;
            Ok(CaptureSession {
                audio,
                capture,
                enumerator,
                endpoint_key,
                channels,
                bits,
                block_align,
                sample_rate: rate,
            })
        };

        let session = setup().map_err(|_| ())?;
        let audio = session.audio;
        let capture = session.capture;
        let enumerator = session.enumerator;
        let endpoint_key = session.endpoint_key;
        let channels = session.channels;
        let bits = session.bits;
        let block_align = session.block_align;
        let sample_rate = session.sample_rate;
        let mut samples = Vec::<f32>::with_capacity(1024);
        let mut last_endpoint_check = Instant::now();
        let mut last_packet_at = Instant::now();
        let mut last_level_update = Instant::now();
        while AUDIO_VISUALIZER_RUNNING.load(Ordering::Relaxed) {
            if last_endpoint_check.elapsed() >= std::time::Duration::from_secs(1) {
                let default_device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .map_err(|_| ())?;
                let current_id = default_device.GetId().map_err(|_| ())?;
                let endpoint_changed = current_id.as_wide() != endpoint_key;
                CoTaskMemFree(Some(current_id.0.cast()));
                if endpoint_changed {
                    return Err(());
                }
                last_endpoint_check = Instant::now();
            }

            loop {
                let packet = capture.GetNextPacketSize().map_err(|_| ())?;
                if packet == 0 {
                    break;
                }
                let mut data = std::ptr::null_mut();
                let mut frames = 0u32;
                let mut flags = 0u32;
                capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)
                    .map_err(|_| ())?;
                if frames > 0 {
                    last_packet_at = Instant::now();
                }
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                for frame in 0..frames as usize {
                    let mut mono = 0.0f32;
                    if !silent && !data.is_null() {
                        for channel in 0..channels as usize {
                            let offset =
                                frame * block_align as usize + channel * (bits / 8) as usize;
                            mono += if bits == 32 {
                                std::ptr::read_unaligned(data.add(offset).cast::<f32>())
                            } else {
                                std::ptr::read_unaligned(data.add(offset).cast::<i16>()) as f32
                                    / 32768.0
                            };
                        }
                        mono /= channels as f32;
                    }
                    samples.push(mono);
                }
                capture.ReleaseBuffer(frames).map_err(|_| ())?;
            }

            while samples.len() >= 512 {
                let block: Vec<f32> = samples.drain(..512).collect();
                let mut levels = [0.0f32; 12];
                for (band, level) in levels.iter_mut().enumerate() {
                    let frequency = 55.0 * 2.0f32.powf(band as f32 * 0.62);
                    if frequency >= sample_rate as f32 * 0.48 {
                        continue;
                    }
                    let omega = 2.0 * std::f32::consts::PI * frequency / sample_rate as f32;
                    let coeff = 2.0 * omega.cos();
                    let (mut s1, mut s2) = (0.0f32, 0.0f32);
                    for sample in &block {
                        let s0 = *sample + coeff * s1 - s2;
                        s2 = s1;
                        s1 = s0;
                    }
                    let power = (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0);
                    *level = (power.sqrt() / 18.0).clamp(0.0, 1.0).powf(0.65);
                }
                if let Ok(mut current) = AUDIO_VISUALIZER_LEVELS.lock() {
                    for (old, new) in current.iter_mut().zip(levels) {
                        *old = if new > *old {
                            new
                        } else {
                            (*old * 0.72).max(new)
                        };
                    }
                }
                last_level_update = Instant::now();
            }

            let now = Instant::now();
            if now.duration_since(last_packet_at) >= std::time::Duration::from_millis(40) {
                // Preserve partial blocks while packets are arriving, but discard stale tail
                // samples after the stream has genuinely gone idle.
                samples.clear();
                let idle_for = now.duration_since(last_level_update);
                if idle_for >= std::time::Duration::from_millis(10) {
                    let block_duration = 512.0 / sample_rate as f32;
                    let decay = 0.72f32.powf(idle_for.as_secs_f32() / block_duration);
                    if let Ok(mut current) = AUDIO_VISUALIZER_LEVELS.lock() {
                        for level in current.iter_mut() {
                            *level *= decay;
                            if *level < 0.01 {
                                *level = 0.0;
                            }
                        }
                    }
                    last_level_update = now;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let _ = audio.Stop();
        Ok(())
    }
}

fn format_speed(bytes_per_sec: f64) -> String {
    if bytes_per_sec >= 1024.0 * 1024.0 {
        format!("{:.1} MB/s", bytes_per_sec / (1024.0 * 1024.0))
    } else if bytes_per_sec >= 1024.0 {
        format!("{:.0} KB/s", bytes_per_sec / 1024.0)
    } else {
        format!("{:.0} B/s", bytes_per_sec)
    }
}

#[derive(Serialize)]
struct MemoryInfo {
    total_bytes: u64,
    used_bytes: u64,
    available_bytes: u64,
    used_percent: f64,
}

#[tauri::command]
fn get_memory_usage() -> MemoryInfo {
    let mut sys = System::new();
    sys.refresh_memory();

    let total = sys.total_memory();
    let used = sys.used_memory();
    let available = sys.available_memory();
    let used_percent = if total > 0 {
        (used as f64 / total as f64) * 100.0
    } else {
        0.0
    };

    MemoryInfo {
        total_bytes: total,
        used_bytes: used,
        available_bytes: available,
        used_percent,
    }
}

#[derive(Serialize)]
struct WifiInfo {
    enabled: bool,
    connected: bool,
    ssid: String,
    signal_level: u8,
    rx_rate: String,
    tx_rate: String,
}

#[cfg(target_os = "windows")]
fn query_connected_network_com() -> (bool, String) {
    use windows::Win32::Networking::NetworkListManager::{
        INetwork, INetworkListManager, NetworkListManager, NLM_ENUM_NETWORK_CONNECTED,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

        if let Ok(nlm) =
            CoCreateInstance::<_, INetworkListManager>(&NetworkListManager, None, CLSCTX_ALL)
        {
            let is_internet = nlm
                .IsConnectedToInternet()
                .map(|b| b.as_bool())
                .unwrap_or(false);
            let is_connected =
                is_internet || nlm.IsConnected().map(|b| b.as_bool()).unwrap_or(false);

            if let Ok(enum_net) = nlm.GetNetworks(NLM_ENUM_NETWORK_CONNECTED) {
                let mut fetched = 0u32;
                let mut net_arr: [Option<INetwork>; 1] = [None];
                if enum_net.Next(&mut net_arr, Some(&mut fetched)).is_ok() && fetched > 0 {
                    if let Some(net) = &net_arr[0] {
                        if let Ok(name_bstr) = net.GetName() {
                            let name = name_bstr.to_string();
                            if !name.trim().is_empty() {
                                return (true, name);
                            }
                        }
                    }
                }
            }

            return (
                is_connected,
                if is_connected {
                    "Connected".into()
                } else {
                    "No Internet".into()
                },
            );
        }

        (false, "Disconnected".into())
    }
}

#[tauri::command]
fn get_wifi_status() -> WifiInfo {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HANDLE;
        use windows::Win32::NetworkManagement::WiFi::{
            wlan_interface_state_connected, wlan_intf_opcode_current_connection, WlanCloseHandle,
            WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle, WlanQueryInterface,
            WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST,
        };

        let (mut rx_rate, mut tx_rate) = ("0 KB/s".to_string(), "0 KB/s".to_string());
        if let Ok(mut slot) = NET_TRACKER.lock() {
            let now = Instant::now();
            if let Some(tracker) = slot.as_mut() {
                let elapsed = now
                    .duration_since(tracker.last_check)
                    .as_secs_f64()
                    .max(0.1);
                tracker.networks.refresh(true);
                let mut total_rx = 0u64;
                let mut total_tx = 0u64;
                for data in tracker.networks.values() {
                    total_rx += data.received();
                    total_tx += data.transmitted();
                }
                rx_rate = format_speed(total_rx as f64 / elapsed);
                tx_rate = format_speed(total_tx as f64 / elapsed);
                tracker.last_check = now;
            } else {
                *slot = Some(NetworkSpeedTracker {
                    networks: Networks::new_with_refreshed_list(),
                    last_check: now,
                });
            }
        }

        let (com_connected, com_name) = query_connected_network_com();

        let mut client_handle = HANDLE::default();
        let mut negotiated_version = 0u32;
        unsafe {
            if WlanOpenHandle(2, None, &mut negotiated_version, &mut client_handle) != 0 {
                return WifiInfo {
                    enabled: com_connected,
                    connected: com_connected,
                    ssid: com_name,
                    signal_level: if com_connected { 3 } else { 0 },
                    rx_rate,
                    tx_rate,
                };
            }

            let mut interface_list: *mut WLAN_INTERFACE_INFO_LIST = core::ptr::null_mut();
            if WlanEnumInterfaces(client_handle, None, &mut interface_list) != 0
                || interface_list.is_null()
            {
                let _ = WlanCloseHandle(client_handle, None);
                return WifiInfo {
                    enabled: com_connected,
                    connected: com_connected,
                    ssid: com_name,
                    signal_level: if com_connected { 3 } else { 0 },
                    rx_rate,
                    tx_rate,
                };
            }

            let count = (*interface_list).dwNumberOfItems;
            if count == 0 {
                WlanFreeMemory(interface_list.cast());
                let _ = WlanCloseHandle(client_handle, None);
                return WifiInfo {
                    enabled: com_connected,
                    connected: com_connected,
                    ssid: com_name,
                    signal_level: if com_connected { 3 } else { 0 },
                    rx_rate,
                    tx_rate,
                };
            }

            let enabled = true;
            let mut connected = com_connected;
            let mut ssid = String::new();
            let mut signal_level = if com_connected { 3 } else { 0 };

            for i in 0..count {
                let info = (*interface_list).InterfaceInfo[i as usize];
                if info.isState == wlan_interface_state_connected {
                    connected = true;
                    let mut data_size = 0u32;
                    let mut data_ptr: *mut core::ffi::c_void = core::ptr::null_mut();
                    if WlanQueryInterface(
                        client_handle,
                        &info.InterfaceGuid,
                        wlan_intf_opcode_current_connection,
                        None,
                        &mut data_size,
                        &mut data_ptr,
                        None,
                    ) == 0
                        && !data_ptr.is_null()
                    {
                        let conn_attr = &*(data_ptr as *const WLAN_CONNECTION_ATTRIBUTES);
                        let raw_ssid = &conn_attr.wlanAssociationAttributes.dot11Ssid;
                        let len = (raw_ssid.uSSIDLength as usize).min(32);
                        if len > 0 {
                            if let Ok(s) = core::str::from_utf8(&raw_ssid.ucSSID[..len]) {
                                if !s.trim().is_empty() {
                                    ssid = s.to_string();
                                }
                            }
                        }
                        let quality = conn_attr.wlanAssociationAttributes.wlanSignalQuality;
                        signal_level = if quality >= 70 {
                            3
                        } else if quality >= 35 {
                            2
                        } else {
                            1
                        };
                        WlanFreeMemory(data_ptr);
                        break;
                    }
                }
            }

            WlanFreeMemory(interface_list.cast());
            let _ = WlanCloseHandle(client_handle, None);

            if ssid.is_empty() {
                ssid = if !com_name.is_empty() && com_name != "Disconnected" {
                    com_name
                } else if connected {
                    "Connected".into()
                } else if enabled {
                    "No Internet".into()
                } else {
                    "Wi-Fi Off".into()
                };
            }

            WifiInfo {
                enabled,
                connected,
                ssid,
                signal_level,
                rx_rate,
                tx_rate,
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        WifiInfo {
            enabled: true,
            connected: true,
            ssid: "Mock-5G".into(),
            signal_level: 3,
            rx_rate: "4.2 MB/s".into(),
            tx_rate: "1.1 MB/s".into(),
        }
    }
}

#[tauri::command]
fn toggle_wifi() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let status = get_wifi_status();
        let target_admin = if status.enabled {
            "disabled"
        } else {
            "enabled"
        };

        let status_res = Command::new("netsh")
            .args([
                "interface",
                "set",
                "interface",
                "name=Wi-Fi",
                &format!("admin={}", target_admin),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status();

        if status_res.is_err() || !status_res.as_ref().map(|s| s.success()).unwrap_or(false) {
            let _ = Command::new("explorer")
                .arg("ms-availablenetworks:")
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }

        Ok(!status.enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(true)
    }
}

#[derive(Serialize, Clone, Debug)]
struct BluetoothInfo {
    enabled: bool,
    connected: bool,
    device_name: Option<String>,
}

#[tauri::command]
fn get_bluetooth_status() -> BluetoothInfo {
    #[cfg(target_os = "windows")]
    {
        use windows::Devices::Radios::{Radio, RadioKind, RadioState};

        if let Ok(op) = Radio::GetRadiosAsync() {
            if let Ok(radios) = op.get() {
                for radio in radios {
                    if let Ok(kind) = radio.Kind() {
                        if kind == RadioKind::Bluetooth {
                            let enabled =
                                radio.State().map(|s| s == RadioState::On).unwrap_or(false);
                            let name = radio.Name().map(|h| h.to_string()).ok();
                            return BluetoothInfo {
                                enabled,
                                connected: enabled,
                                device_name: name,
                            };
                        }
                    }
                }
            }
        }

        BluetoothInfo {
            enabled: false,
            connected: false,
            device_name: None,
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        BluetoothInfo {
            enabled: true,
            connected: true,
            device_name: Some("Nothing Ear".into()),
        }
    }
}

#[tauri::command]
fn toggle_bluetooth() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Devices::Radios::{Radio, RadioKind, RadioState};

        if let Ok(op) = Radio::GetRadiosAsync() {
            if let Ok(radios) = op.get() {
                for radio in radios {
                    if let Ok(kind) = radio.Kind() {
                        if kind == RadioKind::Bluetooth {
                            let current = radio.State().unwrap_or(RadioState::Off);
                            let target = if current == RadioState::On {
                                RadioState::Off
                            } else {
                                RadioState::On
                            };
                            if let Ok(set_op) = radio.SetStateAsync(target) {
                                let _ = set_op.get();
                                return Ok(target == RadioState::On);
                            }
                        }
                    }
                }
            }
        }

        // Fallback: Launch Windows Bluetooth Settings
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let _ = Command::new("explorer")
            .arg("ms-settings:bluetooth")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();

        Err("No Bluetooth radio found, opened Bluetooth settings".into())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(true)
    }
}

#[derive(Serialize, Clone, Debug)]
struct AudioVolumeInfo {
    muted: bool,
    volume: f32,
}

#[tauri::command]
fn get_audio_volume() -> AudioVolumeInfo {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{
            eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            {
                if let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia) {
                    if let Ok(endpoint_volume) =
                        device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
                    {
                        let muted = endpoint_volume
                            .GetMute()
                            .map(|b| b.as_bool())
                            .unwrap_or(false);
                        let volume = endpoint_volume.GetMasterVolumeLevelScalar().unwrap_or(1.0);
                        return AudioVolumeInfo { muted, volume };
                    }
                }
            }

            AudioVolumeInfo {
                muted: false,
                volume: 1.0,
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        AudioVolumeInfo {
            muted: false,
            volume: 0.8,
        }
    }
}

#[tauri::command]
fn toggle_audio_mute() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{
            eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Failed to create device enumerator: {e}"))?;

            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(|e| format!("Failed to get default audio endpoint: {e}"))?;

            let endpoint_volume: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Failed to activate IAudioEndpointVolume: {e}"))?;

            let current_mute = endpoint_volume
                .GetMute()
                .map(|b| b.as_bool())
                .unwrap_or(false);

            let new_mute = !current_mute;
            endpoint_volume
                .SetMute(new_mute, std::ptr::null())
                .map_err(|e| format!("Failed to set mute: {e}"))?;

            Ok(new_mute)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

fn focus_window(win: &tauri::WebviewWindow) {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();
    let _ = win.set_always_on_top(false);
}

#[cfg(target_os = "windows")]
fn round_corners(win: &tauri::WebviewWindow<tauri::Wry>) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };

    if let Ok(hwnd) = win.hwnd() {
        let preference = DWMWCP_ROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                HWND(hwnd.0),
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &preference as *const _ as *const core::ffi::c_void,
                std::mem::size_of_val(&preference) as u32,
            );
        }
    }
}

static SETTINGS_OPENING: AtomicBool = AtomicBool::new(false);

fn open_settings(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        focus_window(&win);
        return;
    }

    if SETTINGS_OPENING.swap(true, Ordering::SeqCst) {
        return;
    }

    let opened = tauri::WebviewWindowBuilder::new(
        app,
        "settings",
        tauri::WebviewUrl::App("settings.html".into()),
    )
    .title("XN Wallpaper")
    .inner_size(720.0, 520.0)
    .center()
    .decorations(false)
    .transparent(true)
    .resizable(false)
    .maximizable(false)
    .additional_browser_args(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,ElasticOverscroll,OverscrollHistoryNavigation,msExperimentalScrolling",
    )
    .build();

    SETTINGS_OPENING.store(false, Ordering::SeqCst);

    if let Ok(win) = opened {
        focus_window(&win);
        #[cfg(target_os = "windows")]
        round_corners(&win);
    }
}

#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle) {
    // Spawn off the WebView2 IPC callback so WebviewWindowBuilder::build()
    // cannot deadlock or stall WebView2 initialization on Windows.
    std::thread::spawn(move || {
        open_settings(&app);
    });
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_UNIT: f64 = 16.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_MIN_SCALE: f64 = 0.75;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_MAX_SCALE: f64 = 1.35;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_WIN_W: f64 = 640.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_WIN_H: f64 = 320.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_COLLAPSED_W: f64 = 156.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_COLLAPSED_H: f64 = 22.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_EXPANDED_W: f64 = 504.0;
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const ISLAND_BASE_EXPANDED_H: f64 = 210.0;

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Clone, Copy)]
struct IslandLayout {
    scale: f64,
    win_w: f64,
    win_h: f64,
    collapsed_w: f64,
    collapsed_h: f64,
    expanded_w: f64,
    expanded_h: f64,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn island_layout(unit: f64, monitor_width_logical: Option<f64>) -> IslandLayout {
    let safe_unit = if unit.is_finite() && unit > 0.0 {
        unit
    } else {
        ISLAND_BASE_UNIT
    };
    let mut scale = (safe_unit / ISLAND_BASE_UNIT).clamp(ISLAND_MIN_SCALE, ISLAND_MAX_SCALE);
    if let Some(width) = monitor_width_logical {
        if width.is_finite() && width > 0.0 {
            let max_width = (width - 32.0).max(280.0);
            let width_scale = max_width / ISLAND_BASE_EXPANDED_W;
            scale = scale.min(width_scale.max(0.5));
        }
    }
    IslandLayout {
        scale,
        win_w: ISLAND_BASE_WIN_W * scale,
        win_h: ISLAND_BASE_WIN_H * scale,
        collapsed_w: ISLAND_BASE_COLLAPSED_W * scale,
        collapsed_h: ISLAND_BASE_COLLAPSED_H * scale,
        expanded_w: ISLAND_BASE_EXPANDED_W * scale,
        expanded_h: ISLAND_BASE_EXPANDED_H * scale,
    }
}

#[cfg(target_os = "windows")]
fn compute_island_origin(app: &tauri::AppHandle, layout: IslandLayout) -> (i32, i32, f64) {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let pos = monitor.position();
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let phys_w = (layout.win_w * scale).round() as i32;
        let x = pos.x + ((size.width as i32 - phys_w) / 2);
        let y = pos.y;
        return (x, y, scale);
    }
    (730, 0, 1.0)
}

#[cfg(target_os = "windows")]
fn update_default_island_rects(win_x: i32, win_y: i32, scale: f64, layout: IslandLayout) {
    let top_pad = (4.0 * layout.scale * scale).round() as i32;
    let side_pad = (4.0 * layout.scale * scale).round() as i32;
    let cx = win_x + (((layout.win_w - layout.collapsed_w) / 2.0) * scale).round() as i32;
    let cy = win_y - top_pad;
    let cw = (layout.collapsed_w * scale).round() as i32;
    let ch = (layout.collapsed_h * scale).round() as i32 + top_pad;

    let ex = win_x + (((layout.win_w - layout.expanded_w) / 2.0) * scale).round() as i32 - side_pad;
    let ey = win_y - top_pad;
    let ew = (layout.expanded_w * scale).round() as i32 + side_pad * 2;
    let eh = (layout.expanded_h * scale).round() as i32 + top_pad;

    mouse_hook::set_island_rects([cx, cy, cx + cw, cy + ch], [ex, ey, ex + ew, ey + eh]);
}

#[cfg(target_os = "windows")]
fn apply_island_layout(app: &tauri::AppHandle, layout: IslandLayout) {
    if let Some(win) = app.get_webview_window("island") {
        let (x, y, scale) = compute_island_origin(app, layout);
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = win.set_size(tauri::PhysicalSize::new(
            (layout.win_w * scale).round() as u32,
            (layout.win_h * scale).round() as u32,
        ));
        update_default_island_rects(x, y, scale, layout);
    }
}

#[cfg(target_os = "windows")]
fn set_island_noactivate(win: &tauri::WebviewWindow, noactivate: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowLongW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    if let Ok(hwnd) = win.hwnd() {
        let hwnd = HWND(hwnd.0);
        unsafe {
            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) | (WS_EX_TOOLWINDOW.0 as i32);
            let next_style = if noactivate {
                ex_style | (WS_EX_NOACTIVATE.0 as i32)
            } else {
                ex_style & !(WS_EX_NOACTIVATE.0 as i32)
            };
            SetWindowLongW(hwnd, GWL_EXSTYLE, next_style);
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_island_window_styles(win: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };

    set_island_noactivate(win, true);
    if let Ok(hwnd) = win.hwnd() {
        let hwnd = HWND(hwnd.0);
        let corner_pref = DWMWCP_DONOTROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_pref as *const _ as *const core::ffi::c_void,
                std::mem::size_of_val(&corner_pref) as u32,
            );
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

#[cfg(target_os = "windows")]
fn create_island_window(app: &tauri::AppHandle) {
    if app.get_webview_window("island").is_some() {
        return;
    }
    let layout = island_layout(ISLAND_BASE_UNIT, None);
    let (x, y, scale) = compute_island_origin(app, layout);
    let built = tauri::WebviewWindowBuilder::new(
        app,
        "island",
        tauri::WebviewUrl::App("island.html".into()),
    )
    .title("XN Dynamic Island")
    .inner_size(layout.win_w, layout.win_h)
    .position(x as f64 / scale, y as f64 / scale)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .shadow(false)
    .visible(false)
    .focused(false)
    .additional_browser_args(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,ElasticOverscroll,OverscrollHistoryNavigation,msExperimentalScrolling",
    )
    .build();

    if let Ok(win) = built {
        let _ = win.set_size(tauri::PhysicalSize::new(
            (layout.win_w * scale).round() as u32,
            (layout.win_h * scale).round() as u32,
        ));
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = win.set_ignore_cursor_events(true);
        apply_island_window_styles(&win);
        update_default_island_rects(x, y, scale, layout);
    }
}

#[cfg(target_os = "windows")]
fn start_island_hover_worker(app: tauri::AppHandle) -> std::sync::mpsc::Sender<bool> {
    use tauri::Emitter;
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    std::thread::Builder::new()
        .name("island_hover_worker".into())
        .spawn(move || {
            while let Ok(mut hovered) = rx.recv() {
                loop {
                    while let Ok(next) = rx.try_recv() {
                        hovered = next;
                    }
                    if hovered {
                        if let Some(win) = app.get_webview_window("island") {
                            let _ = win.set_ignore_cursor_events(false);
                        }
                        let _ = app.emit_to("island", "island-hover", true);
                        break;
                    }

                    if let Some(win) = app.get_webview_window("island") {
                        let _ = win.set_ignore_cursor_events(true);
                    }
                    match rx.recv_timeout(std::time::Duration::from_millis(90)) {
                        Ok(next) => {
                            hovered = next;
                            // `true` cancels collapse; `false` restarts the grace window.
                            continue;
                        }
                        Err(_) => {
                            mouse_hook::clear_island_collapse_pending();
                            if let Some(win) = app.get_webview_window("island") {
                                set_island_noactivate(&win, true);
                            }
                            let _ = app.emit_to("island", "island-hover", false);
                            break;
                        }
                    }
                }
            }
        })
        .expect("failed to spawn island hover worker");
    tx
}

#[derive(serde::Deserialize)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
struct IslandBoundsRect {
    y: f64,
    w: f64,
    h: f64,
}

#[cfg(target_os = "windows")]
static CLIPBOARD_WATCH_ENABLED: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "windows")]
static CLIPBOARD_APP: OnceLock<tauri::AppHandle> = OnceLock::new();
#[cfg(target_os = "windows")]
static CLIPBOARD_SINK_HWND: AtomicIsize = AtomicIsize::new(0);

#[tauri::command]
fn set_island_enabled(app: tauri::AppHandle, enabled: bool, unit: Option<f64>) {
    #[cfg(target_os = "windows")]
    {
        use tauri::Emitter;
        CLIPBOARD_WATCH_ENABLED.store(enabled, Ordering::SeqCst);
        mouse_hook::set_island_enabled(enabled);
        if let Some(win) = app.get_webview_window("island") {
            let _ = win.set_ignore_cursor_events(true);
            if enabled {
                let monitor_width = app.primary_monitor().ok().flatten().map(|m| {
                    let size = m.size();
                    let scale = m.scale_factor().max(0.1);
                    size.width as f64 / scale
                });
                let layout = island_layout(unit.unwrap_or(ISLAND_BASE_UNIT), monitor_width);
                let (x, y, scale) = compute_island_origin(&app, layout);
                let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                let _ = win.set_size(tauri::PhysicalSize::new(
                    (layout.win_w * scale).round() as u32,
                    (layout.win_h * scale).round() as u32,
                ));
                update_default_island_rects(x, y, scale, layout);
                apply_island_window_styles(&win);
                let _ = win.show();
            } else {
                let _ = app.emit_to("island", "island-hover", false);
                let _ = win.hide();
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, enabled, unit);
    }
}

#[tauri::command]
fn set_island_size(app: tauri::AppHandle, unit: f64) {
    #[cfg(target_os = "windows")]
    {
        let monitor_width = app.primary_monitor().ok().flatten().map(|m| {
            let size = m.size();
            let scale = m.scale_factor().max(0.1);
            size.width as f64 / scale
        });
        let layout = island_layout(unit, monitor_width);
        apply_island_layout(&app, layout);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, unit);
    }
}

#[tauri::command]
fn set_island_focusable(app: tauri::AppHandle, focusable: bool) {
    #[cfg(target_os = "windows")]
    {
        if let Some(win) = app.get_webview_window("island") {
            set_island_noactivate(&win, !focusable);
            if focusable {
                let _ = win.set_focus();
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, focusable);
    }
}

#[tauri::command]
fn set_island_bounds(
    app: tauri::AppHandle,
    collapsed: IslandBoundsRect,
    expanded: IslandBoundsRect,
) {
    #[cfg(target_os = "windows")]
    {
        if let Some(win) = app.get_webview_window("island") {
            if let (Ok(origin), Ok(win_size)) = (win.outer_position(), win.inner_size()) {
                let win_w = win_size.width as i32;
                let cw = collapsed.w.round() as i32;
                let cx = origin.x + ((win_w - cw) / 2);
                let cy = origin.y + collapsed.y.round() as i32;
                let ch = collapsed.h.round() as i32;

                let ew = expanded.w.round() as i32;
                let ex = origin.x + ((win_w - ew) / 2);
                let ey = origin.y + expanded.y.round() as i32;
                let eh = expanded.h.round() as i32;

                mouse_hook::set_island_rects(
                    [cx, cy, cx + cw, cy + ch],
                    [ex, ey, ex + ew, ey + eh],
                );
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, collapsed, expanded);
    }
}

#[derive(serde::Deserialize)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
struct RegionInput {
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[tauri::command]
fn set_widget_regions(regions: Vec<RegionInput>) {
    #[cfg(target_os = "windows")]
    mouse_hook::set_regions(
        regions
            .into_iter()
            .map(|r| mouse_hook::WidgetRegion {
                id: r.id,
                rect: [
                    r.x.round() as i32,
                    r.y.round() as i32,
                    r.w.round() as i32,
                    r.h.round() as i32,
                ],
            })
            .collect(),
    );
    #[cfg(not(target_os = "windows"))]
    let _ = regions;
}

#[cfg(target_os = "windows")]
fn prevent_default_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_prevent_default::{Flags, PlatformOptions};

    let dev = cfg!(debug_assertions);

    tauri_plugin_prevent_default::Builder::new()
        .with_flags(Flags::debug())
        .platform(
            PlatformOptions::new()
                .browser_accelerator_keys(dev)
                .default_context_menus(dev)
                .dev_tools(dev)
                .general_autofill(true)
                .password_autosave(false)
                .swipe_navigation(false)
                .pinch_zoom(false),
        )
        .build()
}

#[cfg(not(target_os = "windows"))]
fn prevent_default_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_prevent_default::init()
}

#[derive(Clone, Serialize)]
struct MediaInfo {
    is_playing: bool,
    title: String,
    artist: String,
    album: String,
    cover_base64: String,
    position_secs: f64,
    duration_secs: f64,
}

impl MediaInfo {
    fn idle() -> Self {
        Self {
            is_playing: false,
            title: "Nothing Playing".into(),
            artist: "Idle".into(),
            album: String::new(),
            cover_base64: String::new(),
            position_secs: 0.0,
            duration_secs: 0.0,
        }
    }
}

#[cfg(target_os = "windows")]
static CURRENT_MEDIA: Mutex<Option<MediaInfo>> = Mutex::new(None);

#[cfg(target_os = "windows")]
fn encode_base64(bytes: &[u8]) -> String {
    const BASE64_ALPHABET: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };
        let n = ((b0 as u32) << 16) | ((b1 as u32) << 8) | (b2 as u32);
        encoded.push(BASE64_ALPHABET[((n >> 18) & 63) as usize] as char);
        encoded.push(BASE64_ALPHABET[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            encoded.push(BASE64_ALPHABET[((n >> 6) & 63) as usize] as char);
        } else {
            encoded.push('=');
        }
        if chunk.len() > 2 {
            encoded.push(BASE64_ALPHABET[(n & 63) as usize] as char);
        } else {
            encoded.push('=');
        }
    }
    encoded
}

/// Resolve the best-fit GSMTC session:
/// 1. CurrentSession if actively Playing (user's focused/primary media)
/// 2. Any other session that is actively Playing (background browser tab / Spotify)
/// 3. CurrentSession if paused (the last active session)
/// 4. First session in list as a final fallback
#[cfg(target_os = "windows")]
fn find_media_session() -> Option<windows::Media::Control::GlobalSystemMediaTransportControlsSession>
{
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };

    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .and_then(|op| op.get())
        .ok()?;

    // 1. Prefer CurrentSession if it is actively Playing
    if let Ok(current) = manager.GetCurrentSession() {
        let is_playing = current
            .GetPlaybackInfo()
            .ok()
            .and_then(|p| p.PlaybackStatus().ok())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);

        if is_playing {
            return Some(current);
        }
    }

    // 2. Scan all sessions for any session that is actively Playing
    if let Ok(sessions) = manager.GetSessions() {
        if let Ok(count) = sessions.Size() {
            for i in 0..count {
                if let Ok(s) = sessions.GetAt(i) {
                    let is_playing = s
                        .GetPlaybackInfo()
                        .ok()
                        .and_then(|p| p.PlaybackStatus().ok())
                        .map(|st| {
                            st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                        })
                        .unwrap_or(false);

                    if is_playing {
                        return Some(s);
                    }
                }
            }
        }
    }

    // 3. If nothing is playing, fall back to CurrentSession (last focused media)
    if let Ok(current) = manager.GetCurrentSession() {
        return Some(current);
    }

    // 4. Fall back to first session in list
    if let Ok(sessions) = manager.GetSessions() {
        if let Ok(count) = sessions.Size() {
            if count > 0 {
                return sessions.GetAt(0).ok();
            }
        }
    }

    None
}

#[cfg(target_os = "windows")]
fn query_media_timeline(
    session: &windows::Media::Control::GlobalSystemMediaTransportControlsSession,
    is_playing: bool,
) -> (f64, f64) {
    let Ok(timeline) = session.GetTimelineProperties() else {
        return (0.0, 0.0);
    };
    let start_ticks = timeline.StartTime().map(|t| t.Duration).unwrap_or(0);
    let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
    if end_ticks <= start_ticks {
        return (0.0, 0.0);
    }
    let mut pos_ticks = timeline
        .Position()
        .map(|t| t.Duration)
        .unwrap_or(start_ticks);
    if is_playing {
        if let Ok(updated) = timeline.LastUpdatedTime() {
            let last_ticks = updated.UniversalTime;
            if last_ticks > 0 {
                if let Ok(since_epoch) =
                    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                {
                    let now_win_ticks =
                        (since_epoch.as_nanos() / 100) as i64 + 116_444_736_000_000_000;
                    if last_ticks <= now_win_ticks {
                        pos_ticks = pos_ticks.saturating_add(now_win_ticks - last_ticks);
                    }
                }
            }
        }
    }
    let clamped = pos_ticks.clamp(start_ticks, end_ticks);
    let duration_secs = (end_ticks - start_ticks) as f64 / 10_000_000.0;
    let position_secs = (clamped - start_ticks) as f64 / 10_000_000.0;
    (position_secs, duration_secs)
}

#[cfg(target_os = "windows")]
fn query_media_info_internal(
    last_title: &mut String,
    last_artist: &mut String,
    last_cover: &mut String,
) -> MediaInfo {
    use windows::Storage::Streams::DataReader;

    let session = match find_media_session() {
        Some(s) => s,
        None => return MediaInfo::idle(),
    };

    let is_playing = session
        .GetPlaybackInfo()
        .ok()
        .and_then(|p| p.PlaybackStatus().ok())
        .map(|s| {
            s == windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
        })
        .unwrap_or(false);

    let (position_secs, duration_secs) = query_media_timeline(&session, is_playing);

    let media_props = session
        .TryGetMediaPropertiesAsync()
        .and_then(|op| op.get())
        .ok();

    let (title, artist, album) = if let Some(props) = media_props.as_ref() {
        let t = props.Title().map(|h| h.to_string()).unwrap_or_default();
        let a = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        let alb = props
            .AlbumTitle()
            .map(|h| h.to_string())
            .unwrap_or_default();
        (t, a, alb)
    } else {
        (String::new(), String::new(), String::new())
    };

    if title.is_empty() && artist.is_empty() {
        return MediaInfo {
            is_playing,
            title: if is_playing {
                "Audio Playing".into()
            } else {
                "Nothing Playing".into()
            },
            artist: if is_playing {
                "System Audio".into()
            } else {
                "Idle".into()
            },
            album: String::new(),
            cover_base64: String::new(),
            position_secs,
            duration_secs,
        };
    }

    let mut cover_base64 = String::new();
    let track_changed = *last_title != title || *last_artist != artist;

    if !track_changed && !last_cover.is_empty() {
        cover_base64 = last_cover.clone();
    } else if let Some(props) = media_props.as_ref() {
        if let Ok(thumb_ref) = props.Thumbnail() {
            if let Ok(stream_op) = thumb_ref.OpenReadAsync() {
                if let Ok(stream) = stream_op.get() {
                    if let Ok(size) = stream.Size() {
                        if size > 0 && size < 5 * 1024 * 1024 {
                            if let Ok(reader) = DataReader::CreateDataReader(&stream) {
                                if reader
                                    .LoadAsync(size as u32)
                                    .and_then(|op| op.get())
                                    .is_ok()
                                {
                                    let mut bytes = vec![0u8; size as usize];
                                    if reader.ReadBytes(&mut bytes).is_ok() {
                                        cover_base64 = format!(
                                            "data:image/jpeg;base64,{}",
                                            encode_base64(&bytes)
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        *last_title = title.clone();
        *last_artist = artist.clone();
        *last_cover = cover_base64.clone();
    }

    MediaInfo {
        is_playing,
        title,
        artist: if artist.is_empty() {
            "Media Player".into()
        } else {
            artist
        },
        album: if album.is_empty() {
            "Nothing OS".into()
        } else {
            album
        },
        cover_base64,
        position_secs,
        duration_secs,
    }
}

#[cfg(target_os = "windows")]
fn start_media_monitor() {
    std::thread::Builder::new()
        .name("media_monitor".into())
        .spawn(|| {
            let mut last_title = String::new();
            let mut last_artist = String::new();
            let mut last_cover = String::new();

            loop {
                let info =
                    query_media_info_internal(&mut last_title, &mut last_artist, &mut last_cover);
                if let Ok(mut slot) = CURRENT_MEDIA.lock() {
                    *slot = Some(info);
                }
                std::thread::sleep(std::time::Duration::from_millis(600));
            }
        })
        .expect("failed to spawn media monitor thread");
}

#[tauri::command]
fn get_media_status() -> MediaInfo {
    #[cfg(target_os = "windows")]
    {
        if let Ok(guard) = CURRENT_MEDIA.lock() {
            if let Some(info) = guard.as_ref() {
                return info.clone();
            }
        }
        MediaInfo::idle()
    }
    #[cfg(not(target_os = "windows"))]
    {
        MediaInfo::idle()
    }
}

#[cfg(target_os = "windows")]
fn try_seek_session_by_delta(
    session: &windows::Media::Control::GlobalSystemMediaTransportControlsSession,
    delta_seconds: i64,
) -> bool {
    let Ok(timeline) = session.GetTimelineProperties() else {
        return false;
    };
    let Ok(pos) = timeline.Position() else {
        return false;
    };
    let start_ticks = timeline.StartTime().map(|t| t.Duration).unwrap_or(0);
    let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
    let current_ticks = pos.Duration;
    let new_ticks = (current_ticks + delta_seconds * 10_000_000).max(start_ticks);
    let target_ticks = if end_ticks > start_ticks {
        new_ticks.min(end_ticks)
    } else {
        new_ticks
    };
    session
        .TryChangePlaybackPositionAsync(target_ticks)
        .and_then(|op| op.get())
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn try_skip_session(
    session: &windows::Media::Control::GlobalSystemMediaTransportControlsSession,
    forward: bool,
) -> bool {
    let controls = session
        .GetPlaybackInfo()
        .ok()
        .and_then(|info| info.Controls().ok());
    let skip_enabled = controls
        .map(|c| {
            if forward {
                c.IsNextEnabled().unwrap_or(true)
            } else {
                c.IsPreviousEnabled().unwrap_or(true)
            }
        })
        .unwrap_or(true);
    if !skip_enabled {
        return false;
    }
    let op = if forward {
        session.TrySkipNextAsync()
    } else {
        session.TrySkipPreviousAsync()
    };
    op.and_then(|o| o.get()).unwrap_or(false)
}

#[tauri::command]
fn toggle_media_playback() -> bool {
    #[cfg(target_os = "windows")]
    {
        std::thread::spawn(|| {
            if let Some(session) = find_media_session() {
                if let Ok(op) = session.TryTogglePlayPauseAsync() {
                    let _ = op.get();
                }
            }
        });
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[tauri::command]
fn next_media_track() -> bool {
    #[cfg(target_os = "windows")]
    {
        std::thread::spawn(|| {
            if let Some(session) = find_media_session() {
                if !try_skip_session(&session, true) {
                    let _ = try_seek_session_by_delta(&session, 10);
                }
            }
        });
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[tauri::command]
fn previous_media_track() -> bool {
    #[cfg(target_os = "windows")]
    {
        std::thread::spawn(|| {
            if let Some(session) = find_media_session() {
                if !try_skip_session(&session, false) {
                    let _ = try_seek_session_by_delta(&session, -10);
                }
            }
        });
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

#[tauri::command]
fn seek_media(delta_seconds: i64) -> bool {
    #[cfg(target_os = "windows")]
    {
        std::thread::spawn(move || {
            if let Some(session) = find_media_session() {
                if !try_seek_session_by_delta(&session, delta_seconds) {
                    let _ = try_skip_session(&session, delta_seconds > 0);
                }
            }
        });
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = delta_seconds;
        true
    }
}

#[tauri::command]
fn seek_media_to(position_secs: f64) -> bool {
    #[cfg(target_os = "windows")]
    {
        std::thread::spawn(move || {
            if let Some(session) = find_media_session() {
                if let Ok(timeline) = session.GetTimelineProperties() {
                    let start_ticks = timeline.StartTime().map(|t| t.Duration).unwrap_or(0);
                    let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
                    let offset_ticks = (position_secs.max(0.0) * 10_000_000.0).round() as i64;
                    let target_ticks = if end_ticks > start_ticks {
                        start_ticks
                            .saturating_add(offset_ticks)
                            .clamp(start_ticks, end_ticks)
                    } else {
                        start_ticks.saturating_add(offset_ticks)
                    };
                    if let Ok(op) = session.TryChangePlaybackPositionAsync(target_ticks) {
                        let _ = op.get();
                    }
                }
            }
        });
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = position_secs;
        true
    }
}

// ---------------------------------------------------------------------------
// Screen Time Tracking Subsystem
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenTimeApp {
    pub name: String,
    pub seconds: u64,
    pub percentage: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyScreenTime {
    pub day_offset: i32, // -9 to 0 (0 = today)
    pub seconds: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenTimeData {
    pub total_seconds: u64,
    pub top_apps: Vec<ScreenTimeApp>,
    pub history_days: Vec<DailyScreenTime>,
}

static CURRENT_DAY: Mutex<u32> = Mutex::new(0);
static APP_DURATIONS: Mutex<Option<std::collections::HashMap<String, u64>>> = Mutex::new(None);
static DAILY_HISTORY: Mutex<Option<std::collections::HashMap<u32, u64>>> = Mutex::new(None);

fn get_today_key() -> u32 {
    let now = std::time::SystemTime::now();
    match now.duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => (d.as_secs() / 86400) as u32,
        Err(_) => 0,
    }
}

#[cfg(target_os = "windows")]
fn clean_app_name(exe: &str) -> String {
    let lower = exe.to_lowercase();
    if lower.contains("code") {
        return "VS Code".to_string();
    }
    if lower.contains("chrome") {
        return "Chrome".to_string();
    }
    if lower.contains("msedge") || lower.contains("edge") {
        return "Edge".to_string();
    }
    if lower.contains("spotify") {
        return "Spotify".to_string();
    }
    if lower.contains("discord") {
        return "Discord".to_string();
    }
    if lower.contains("firefox") {
        return "Firefox".to_string();
    }
    if lower.contains("brave") {
        return "Brave".to_string();
    }
    if lower.contains("explorer") {
        return "Explorer".to_string();
    }
    if lower.contains("windowsterminal") || lower.contains("powershell") || lower.contains("cmd") {
        return "Terminal".to_string();
    }
    if lower.contains("slack") {
        return "Slack".to_string();
    }
    if lower.contains("telegram") {
        return "Telegram".to_string();
    }
    if lower.contains("notion") {
        return "Notion".to_string();
    }
    if lower.contains("figma") {
        return "Figma".to_string();
    }
    if lower.contains("steam") {
        return "Steam".to_string();
    }

    let base = exe.trim_end_matches(".exe").trim_end_matches(".EXE");
    if base.is_empty() {
        return "Desktop".to_string();
    }
    let mut chars = base.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

#[cfg(target_os = "windows")]
fn get_active_foreground_app() -> Option<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut buf = [0u16; 512];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_FORMAT(0),
                windows::core::PWSTR(buf.as_mut_ptr()),
                &mut size,
            );
            let _ = CloseHandle(handle);
            if ok.is_ok() && size > 0 {
                let raw_path = String::from_utf16_lossy(&buf[..size as usize]);
                let exe_name = raw_path.rsplit('\\').next().unwrap_or(&raw_path);
                return Some(clean_app_name(exe_name));
            }
        }
        None
    }
}

#[cfg(target_os = "windows")]
fn start_screentime_tracker() {
    std::thread::spawn(|| loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        if let Some(app) = get_active_foreground_app() {
            let app_lower = app.to_lowercase();
            if app_lower.contains("nothing-wallpaper")
                || app_lower.contains("xn wallpaper")
                || app_lower.contains("xn-wallpaper")
            {
                continue;
            }
            let today = get_today_key();
            let mut day_guard = CURRENT_DAY.lock().unwrap_or_else(|e| e.into_inner());
            let mut app_guard = APP_DURATIONS.lock().unwrap_or_else(|e| e.into_inner());
            let mut hist_guard = DAILY_HISTORY.lock().unwrap_or_else(|e| e.into_inner());

            let map = app_guard.get_or_insert_with(std::collections::HashMap::new);
            let hist_map = hist_guard.get_or_insert_with(std::collections::HashMap::new);

            if *day_guard != today {
                *day_guard = today;
                map.clear();
            }
            *map.entry(app).or_insert(0) += 1;
            *hist_map.entry(today).or_insert(0) += 1;
        }
    });
}

#[tauri::command]
fn get_screen_time() -> ScreenTimeData {
    let app_guard = APP_DURATIONS.lock().unwrap_or_else(|e| e.into_inner());
    let map = match &*app_guard {
        Some(m) => m.clone(),
        None => std::collections::HashMap::new(),
    };

    let total_seconds: u64 = map.values().sum();
    let mut items: Vec<(String, u64)> = map.into_iter().collect();
    items.sort_by_key(|b| std::cmp::Reverse(b.1));

    let mut top_apps: Vec<ScreenTimeApp> = items
        .iter()
        .take(4)
        .map(|(name, seconds)| {
            let percentage = if total_seconds > 0 {
                (*seconds as f32 / total_seconds as f32) * 100.0
            } else {
                0.0
            };
            ScreenTimeApp {
                name: name.clone(),
                seconds: *seconds,
                percentage,
            }
        })
        .collect();

    let top4_sum: u64 = top_apps.iter().map(|app| app.seconds).sum();
    if total_seconds > top4_sum {
        let other_seconds = total_seconds - top4_sum;
        let percentage = (other_seconds as f32 / total_seconds as f32) * 100.0;
        top_apps.push(ScreenTimeApp {
            name: "Other".to_string(),
            seconds: other_seconds,
            percentage,
        });
    }

    let today = get_today_key();
    let hist_guard = DAILY_HISTORY.lock().unwrap_or_else(|e| e.into_inner());
    let hist_map = match &*hist_guard {
        Some(h) => h.clone(),
        None => std::collections::HashMap::new(),
    };

    let mut history_days = Vec::with_capacity(10);
    for offset in -9..=0 {
        let day_key = if offset < 0 {
            today.saturating_sub((-offset) as u32)
        } else {
            today
        };
        let seconds = hist_map.get(&day_key).copied().unwrap_or(0);
        history_days.push(DailyScreenTime {
            day_offset: offset,
            seconds,
        });
    }

    ScreenTimeData {
        total_seconds,
        top_apps,
        history_days,
    }
}

#[derive(Serialize)]
struct BatteryInfo {
    has_battery: bool,
    percent: u8,
    charging: bool,
    ac_online: bool,
}

#[cfg(target_os = "windows")]
static CLIPBOARD_LOCK: Mutex<()> = Mutex::new(());

#[cfg(target_os = "windows")]
fn read_windows_clipboard_text() -> Result<Option<String>, ()> {
    let _guard = CLIPBOARD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_err() {
            return Ok(None);
        }
        if OpenClipboard(None).is_err() {
            return Err(());
        }
        let handle = match GetClipboardData(CF_UNICODETEXT.0 as u32) {
            Ok(h) => h,
            Err(_) => {
                let _ = CloseClipboard();
                return Ok(None);
            }
        };
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            let _ = CloseClipboard();
            return Ok(None);
        }
        let bytes = GlobalSize(hglobal);
        let max_units = if bytes == 0 {
            0
        } else {
            (bytes / 2).saturating_sub(1)
        };
        let mut len = 0usize;
        while len < max_units {
            if *ptr.add(len) == 0 {
                break;
            }
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        let text = OsString::from_wide(slice).to_string_lossy().into_owned();
        let _ = GlobalUnlock(hglobal);
        let _ = CloseClipboard();
        if text.trim().is_empty() {
            Ok(None)
        } else {
            Ok(Some(text))
        }
    }
}

#[cfg(target_os = "windows")]
fn handle_clipboard_update() {
    use tauri::Emitter;

    if !CLIPBOARD_WATCH_ENABLED.load(Ordering::SeqCst) {
        return;
    }
    for attempt in 0..3 {
        match read_windows_clipboard_text() {
            Ok(Some(text)) => {
                if let Some(app) = CLIPBOARD_APP.get() {
                    let _ = app.emit_to("island", "clipboard-updated", text);
                }
                return;
            }
            Ok(None) => return,
            Err(()) if attempt < 2 => {
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
            Err(()) => return,
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn clipboard_wndproc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::System::DataExchange::RemoveClipboardFormatListener;
    use windows::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, PostQuitMessage, WM_APP, WM_CLIPBOARDUPDATE,
    };

    if msg == WM_CLIPBOARDUPDATE {
        let _ = std::panic::catch_unwind(handle_clipboard_update);
    } else if msg == WM_APP {
        let _ = RemoveClipboardFormatListener(hwnd);
        PostQuitMessage(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

#[cfg(target_os = "windows")]
fn start_clipboard_monitor(app: tauri::AppHandle) {
    let _ = CLIPBOARD_APP.set(app);
    std::thread::Builder::new()
        .name("clipboard_monitor".into())
        .spawn(|| {
            use windows::core::w;
            use windows::Win32::Foundation::HINSTANCE;
            use windows::Win32::System::DataExchange::AddClipboardFormatListener;
            use windows::Win32::System::LibraryLoader::GetModuleHandleW;
            use windows::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DispatchMessageW, GetMessageW, RegisterClassW, TranslateMessage,
                HWND_MESSAGE, MSG, WINDOW_EX_STYLE, WINDOW_STYLE, WNDCLASSW,
            };

            unsafe {
                let hmodule = GetModuleHandleW(None).unwrap_or_default();
                let hinstance = HINSTANCE(hmodule.0);
                let class_name = w!("NothingWPClipboardSink");
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(clipboard_wndproc),
                    hInstance: hinstance,
                    lpszClassName: class_name,
                    ..Default::default()
                };
                if RegisterClassW(&wc) == 0 {
                    return;
                }
                let Ok(hwnd) = CreateWindowExW(
                    WINDOW_EX_STYLE::default(),
                    class_name,
                    class_name,
                    WINDOW_STYLE::default(),
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    Some(hinstance),
                    None,
                ) else {
                    return;
                };
                if AddClipboardFormatListener(hwnd).is_err() {
                    return;
                }
                CLIPBOARD_SINK_HWND.store(hwnd.0 as isize, Ordering::Relaxed);
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        })
        .expect("failed to spawn clipboard monitor thread");
}

#[cfg(target_os = "windows")]
fn stop_clipboard_monitor() {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_APP};

    let sink = CLIPBOARD_SINK_HWND.swap(0, Ordering::Relaxed);
    if sink != 0 {
        unsafe {
            let _ = PostMessageW(Some(HWND(sink as *mut _)), WM_APP, WPARAM(0), LPARAM(0));
        }
    }
}

#[tauri::command]
fn get_clipboard_text() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        read_windows_clipboard_text().ok().flatten()
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

#[cfg(target_os = "windows")]
fn clipboard_owner_hwnd(app: &tauri::AppHandle) -> Option<isize> {
    let sink = CLIPBOARD_SINK_HWND.load(Ordering::Relaxed);
    if sink != 0 {
        return Some(sink);
    }
    for label in ["island", "main"] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(hwnd) = win.hwnd() {
                return Some(hwnd.0 as isize);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn write_windows_clipboard_text(text: &str, owner_raw: Option<isize>) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    let Some(owner_ptr) = owner_raw.filter(|&ptr| ptr != 0) else {
        return Err("No clipboard owner window available".to_string());
    };
    let owner = Some(HWND(owner_ptr as *mut _));

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = wide.len() * std::mem::size_of::<u16>();

    for attempt in 0..3 {
        let _guard = CLIPBOARD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        unsafe {
            if let Err(err) = OpenClipboard(owner) {
                drop(_guard);
                if attempt < 2 {
                    std::thread::sleep(std::time::Duration::from_millis(15));
                    continue;
                }
                return Err(err.to_string());
            }
            let result = (|| -> Result<(), String> {
                EmptyClipboard().map_err(|e| e.to_string())?;
                let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|e| e.to_string())?;
                let ptr = GlobalLock(hmem) as *mut u16;
                if ptr.is_null() {
                    let _ = GlobalFree(Some(HGLOBAL(hmem.0)));
                    return Err("GlobalLock failed".to_string());
                }
                std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                let _ = GlobalUnlock(hmem);
                if let Err(err) = SetClipboardData(CF_UNICODETEXT.0 as u32, Some(HANDLE(hmem.0))) {
                    let _ = GlobalFree(Some(HGLOBAL(hmem.0)));
                    return Err(err.to_string());
                }
                Ok(())
            })();
            let _ = CloseClipboard();
            return result;
        }
    }
    Err("Failed to open clipboard".to_string())
}

#[tauri::command]
async fn set_clipboard_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let owner_raw = clipboard_owner_hwnd(&app);
        tauri::async_runtime::spawn_blocking(move || write_windows_clipboard_text(&text, owner_raw))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, text);
        Err("Clipboard not supported on this platform".to_string())
    }
}

#[tauri::command]
fn get_battery_status() -> BatteryInfo {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

        let mut status = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut status) }.is_ok() {
            let no_battery = (status.BatteryFlag & 128) != 0 || status.BatteryLifePercent == 255;
            let ac_online = status.ACLineStatus == 1;
            let charging = (status.BatteryFlag & 8) != 0;
            let percent = if no_battery {
                100
            } else {
                status.BatteryLifePercent.min(100)
            };
            return BatteryInfo {
                has_battery: !no_battery,
                percent,
                charging,
                ac_online,
            };
        }
        BatteryInfo {
            has_battery: false,
            percent: 100,
            charging: false,
            ac_online: true,
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        BatteryInfo {
            has_battery: true,
            percent: 84,
            charging: true,
            ac_online: true,
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            open_settings(app);
        }))
        .plugin(tauri_plugin_wallpaper::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(prevent_default_plugin())
        .invoke_handler(tauri::generate_handler![
            get_memory_usage,
            open_settings_window,
            set_widget_regions,
            get_wifi_status,
            toggle_wifi,
            get_bluetooth_status,
            toggle_bluetooth,
            get_audio_volume,
            set_audio_visualizer_active,
            get_audio_visualizer_levels,
            toggle_audio_mute,
            get_media_status,
            toggle_media_playback,
            next_media_track,
            previous_media_track,
            seek_media,
            seek_media_to,
            get_screen_time,
            get_battery_status,
            get_clipboard_text,
            set_clipboard_text,
            set_island_enabled,
            set_island_size,
            set_island_bounds,
            set_island_focusable,
        ])
        .setup(|app| {
            let handle = app.handle();
            handle
                .wallpaper()
                .attach(tauri_plugin_wallpaper::AttachRequest::new("main"))?;

            #[cfg(target_os = "windows")]
            {
                let window = app.get_webview_window("main").unwrap();
                let hwnd = window.hwnd().unwrap();
                mouse_hook::set_emitter(app.handle().clone());
                let island_tx = start_island_hover_worker(app.handle().clone());
                mouse_hook::set_island_sender(island_tx);
                create_island_window(app.handle());
                mouse_hook::install(hwnd.0 as isize);
                start_media_monitor();
                start_screentime_tracker();
                start_clipboard_monitor(app.handle().clone());
            }

            // System tray
            {
                use tauri::menu::{Menu, MenuItem};
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

                let settings_item =
                    MenuItem::with_id(handle, "settings", "Settings", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(handle, "quit", "Quit", true, None::<&str>)?;
                let menu = Menu::with_items(handle, &[&settings_item, &quit_item])?;

                let _tray = TrayIconBuilder::with_id("main-tray")
                    .icon(app.default_window_icon().unwrap().clone())
                    .tooltip("XN Wallpaper")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "settings" => open_settings(app),
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            open_settings(tray.app_handle());
                        }
                    })
                    .build(app)?;
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, event| {
            #[cfg(target_os = "windows")]
            if let tauri::RunEvent::Exit = event {
                stop_clipboard_monitor();
                mouse_hook::uninstall();
            }
        });
}
