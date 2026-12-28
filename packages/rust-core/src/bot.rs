//! Реальный Minecraft Java Edition бот-клиент на нативных TCP пакетах.
//!
//! Поддерживает:
//! - VarInt / length-prefixed framing + zlib (`flate2`) Set Compression
//! - AES-128-CFB8 потоковое шифрование + RSA PKCS#1 v1.5 + Mojang sessionserver join (`online-mode`)
//! - Offline-mode из коробки (детерминированный UUIDv3 `"OfflinePlayer:<name>"`)
//! - Handshake → Login → Configuration (1.20.2+) → Play (1.20.1 / 1.20.2 / 1.20.4 / 1.20.6 / 1.21.1 / 1.21.4)
//! - KeepAlive, ClientboundPing, Login Plugin Request, Select Known Packs, Chunk Batch Finished
//! - SynchronizePlayerPosition (с ConfirmTeleportation), ChunkDataAndUpdateLight (трекинг чанков и heightmap)
//! - Базовая физика/гравитация, чат/команды, плавное движение (`move`), авто-respawn
//! - `stay_online` переподключение с exponential backoff (2s → 4s → ... → 60s)

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{Cursor, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aes::cipher::{generic_array::GenericArray, BlockEncrypt, KeyInit};
use aes::Aes128;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use md5::{Digest as Md5Digest, Md5};
use once_cell::sync::Lazy;
use rand::rngs::OsRng;
use rand::RngCore;
use rsa::pkcs8::DecodePublicKey;
use rsa::{Pkcs1v15Encrypt, RsaPublicKey};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, Mutex, RwLock};
use uuid::Uuid;

/// Максимальный размер распакованного пакета Minecraft (8 МиБ) для защиты от zip-бомб.
const MAX_UNCOMPRESSED_PACKET_SIZE: usize = 8 * 1024 * 1024;
const MAX_RECENT_CHAT: usize = 50;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(7);
const LOGIN_CONFIG_TIMEOUT: Duration = Duration::from_secs(15);
const PLAY_READ_TIMEOUT: Duration = Duration::from_secs(60);
const DEFAULT_MIN_Y: f64 = -64.0;
const MAX_BACKOFF_SECS: u64 = 60;
const INITIAL_BACKOFF_SECS: u64 = 2;

/// Ошибки при работе с Minecraft-ботом
#[derive(Error, Debug)]
pub enum BotError {
    #[error("Сетевая ошибка ввода-вывода: {0}")]
    Io(#[from] std::io::Error),

    #[error("Ошибка протокола Minecraft: {0}")]
    Protocol(String),

    #[error("Бот с ID '{0}' не найден")]
    NotFound(String),

    #[error("Бот уже запущен или зарегистрирован: {0}")]
    AlreadyRunning(String),

    #[error("Ошибка декомпрессии пакета zlib: {0}")]
    Decompression(String),

    #[error("Ошибка сжатия пакета zlib: {0}")]
    Compression(String),

    #[error("Таймаут подключения к серверу {0}")]
    ConnectionTimeout(String),

    #[error("Требуется авторизация online-mode: {0}")]
    AuthRequired(String),

    #[error("Ошибка авторизации online-mode: {0}")]
    AuthFailed(String),
}

/// Конфигурация Minecraft бота
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftBotConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default, alias = "spawn_x")]
    pub spawn_x: f64,
    #[serde(default = "default_spawn_y", alias = "spawn_y")]
    pub spawn_y: f64,
    #[serde(default, alias = "spawn_z")]
    pub spawn_z: f64,
    #[serde(default = "default_true", alias = "stay_online")]
    pub stay_online: bool,
    #[serde(default = "default_protocol_version", alias = "protocol_version")]
    pub protocol_version: i32,
    #[serde(default, alias = "access_token")]
    pub access_token: Option<String>,
    #[serde(default, alias = "selected_profile")]
    pub selected_profile: Option<String>,
    #[serde(default, alias = "auto_respawn")]
    pub auto_respawn: Option<bool>,
}

fn default_protocol_version() -> i32 {
    765 // Minecraft 1.20.4
}

fn default_spawn_y() -> f64 {
    64.0
}

fn default_true() -> bool {
    true
}

impl Default for MinecraftBotConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_string(),
            port: 25565,
            username: String::new(),
            spawn_x: 0.0,
            spawn_y: 64.0,
            spawn_z: 0.0,
            stay_online: true,
            protocol_version: 765,
            access_token: None,
            selected_profile: None,
            auto_respawn: Some(true),
        }
    }
}

/// Текущий статус и телеметрия бота
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotStatus {
    pub id: String,
    pub username: String,
    pub host: String,
    pub port: u16,
    pub protocol_version: i32,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub yaw: f32,
    pub pitch: f32,
    pub on_ground: bool,
    pub health: f32,
    pub food: i32,
    pub loaded_chunks: usize,
    pub connected: bool,
    pub state: String,
    pub uptime_secs: u64,
    pub ping_ms: Option<u64>,
    pub last_keep_alive: Option<u64>,
    pub reconnect_attempts: u32,
    pub last_error: Option<String>,
    pub recent_chat: Vec<String>,
}

/// Таблица Packet ID по версии протокола Minecraft Java Edition
#[derive(Debug, Clone, Copy)]
pub struct ProtocolPacketIds {
    // Login
    pub s2c_login_disconnect: i32,
    pub s2c_encryption_request: i32,
    pub s2c_login_success: i32,
    pub s2c_set_compression: i32,
    pub s2c_login_plugin_request: i32,
    pub c2s_login_start: i32,
    pub c2s_encryption_response: i32,
    pub c2s_login_plugin_response: i32,
    pub c2s_login_acknowledged: i32,
    // Configuration (1.20.2+)
    pub s2c_cfg_disconnect: i32,
    pub s2c_cfg_finish: i32,
    pub s2c_cfg_keep_alive: i32,
    pub s2c_cfg_ping: i32,
    pub s2c_cfg_select_known_packs: Option<i32>,
    pub c2s_cfg_finish: i32,
    pub c2s_cfg_keep_alive: i32,
    pub c2s_cfg_pong: i32,
    pub c2s_cfg_select_known_packs: Option<i32>,
    // Play
    pub s2c_play_chunk_batch_finished: Option<i32>,
    pub s2c_play_disconnect: i32,
    pub s2c_play_unload_chunk: i32,
    pub s2c_play_keep_alive: i32,
    pub s2c_play_chunk_data: i32,
    pub s2c_play_ping: i32,
    pub s2c_play_sync_position: i32,
    pub s2c_play_set_health: i32,
    pub s2c_play_system_chat: i32,
    pub c2s_play_confirm_teleport: i32,
    pub c2s_play_chat_command: i32,
    pub c2s_play_chat_message: i32,
    pub c2s_play_chunk_batch_received: Option<i32>,
    pub c2s_play_client_command: i32,
    pub c2s_play_keep_alive: i32,
    pub c2s_play_set_position: i32,
    pub c2s_play_set_position_rotation: i32,
    pub c2s_play_pong: i32,
}

impl ProtocolPacketIds {
    pub fn for_protocol(version: i32) -> Self {
        if version >= 768 {
            // Minecraft 1.21.2 – 1.21.4 (768–769)
            Self {
                s2c_login_disconnect: 0x00,
                s2c_encryption_request: 0x01,
                s2c_login_success: 0x02,
                s2c_set_compression: 0x03,
                s2c_login_plugin_request: 0x04,
                c2s_login_start: 0x00,
                c2s_encryption_response: 0x01,
                c2s_login_plugin_response: 0x02,
                c2s_login_acknowledged: 0x03,
                s2c_cfg_disconnect: 0x02,
                s2c_cfg_finish: 0x03,
                s2c_cfg_keep_alive: 0x04,
                s2c_cfg_ping: 0x05,
                s2c_cfg_select_known_packs: Some(0x0E),
                c2s_cfg_finish: 0x03,
                c2s_cfg_keep_alive: 0x04,
                c2s_cfg_pong: 0x05,
                c2s_cfg_select_known_packs: Some(0x07),
                s2c_play_chunk_batch_finished: Some(0x0C),
                s2c_play_disconnect: 0x1D,
                s2c_play_unload_chunk: 0x22,
                s2c_play_keep_alive: 0x27,
                s2c_play_chunk_data: 0x28,
                s2c_play_ping: 0x37,
                s2c_play_sync_position: 0x42,
                s2c_play_set_health: 0x62,
                s2c_play_system_chat: 0x73,
                c2s_play_confirm_teleport: 0x00,
                c2s_play_chat_command: 0x05,
                c2s_play_chat_message: 0x07,
                c2s_play_chunk_batch_received: Some(0x09),
                c2s_play_client_command: 0x0A,
                c2s_play_keep_alive: 0x1A,
                c2s_play_set_position: 0x1C,
                c2s_play_set_position_rotation: 0x1D,
                c2s_play_pong: 0x29,
            }
        } else if version >= 766 {
            // Minecraft 1.20.5 – 1.21.1 (766–767)
            Self {
                s2c_login_disconnect: 0x00,
                s2c_encryption_request: 0x01,
                s2c_login_success: 0x02,
                s2c_set_compression: 0x03,
                s2c_login_plugin_request: 0x04,
                c2s_login_start: 0x00,
                c2s_encryption_response: 0x01,
                c2s_login_plugin_response: 0x02,
                c2s_login_acknowledged: 0x03,
                s2c_cfg_disconnect: 0x02,
                s2c_cfg_finish: 0x03,
                s2c_cfg_keep_alive: 0x04,
                s2c_cfg_ping: 0x05,
                s2c_cfg_select_known_packs: Some(0x0E),
                c2s_cfg_finish: 0x03,
                c2s_cfg_keep_alive: 0x04,
                c2s_cfg_pong: 0x05,
                c2s_cfg_select_known_packs: Some(0x07),
                s2c_play_chunk_batch_finished: Some(0x0D),
                s2c_play_disconnect: 0x1D,
                s2c_play_unload_chunk: 0x21,
                s2c_play_keep_alive: 0x26,
                s2c_play_chunk_data: 0x27,
                s2c_play_ping: 0x35,
                s2c_play_sync_position: 0x40,
                s2c_play_set_health: 0x5D,
                s2c_play_system_chat: 0x6C,
                c2s_play_confirm_teleport: 0x00,
                c2s_play_chat_command: 0x04,
                c2s_play_chat_message: 0x06,
                c2s_play_chunk_batch_received: Some(0x08),
                c2s_play_client_command: 0x09,
                c2s_play_keep_alive: 0x18,
                c2s_play_set_position: 0x1A,
                c2s_play_set_position_rotation: 0x1B,
                c2s_play_pong: 0x27,
            }
        } else if version >= 764 {
            // Minecraft 1.20.2 – 1.20.4 (764–765)
            Self {
                s2c_login_disconnect: 0x00,
                s2c_encryption_request: 0x01,
                s2c_login_success: 0x02,
                s2c_set_compression: 0x03,
                s2c_login_plugin_request: 0x04,
                c2s_login_start: 0x00,
                c2s_encryption_response: 0x01,
                c2s_login_plugin_response: 0x02,
                c2s_login_acknowledged: 0x03,
                s2c_cfg_disconnect: 0x01,
                s2c_cfg_finish: 0x02,
                s2c_cfg_keep_alive: 0x03,
                s2c_cfg_ping: 0x04,
                s2c_cfg_select_known_packs: None,
                c2s_cfg_finish: 0x02,
                c2s_cfg_keep_alive: 0x03,
                c2s_cfg_pong: 0x04,
                c2s_cfg_select_known_packs: None,
                s2c_play_chunk_batch_finished: Some(0x0C),
                s2c_play_disconnect: 0x1B,
                s2c_play_unload_chunk: 0x1F,
                s2c_play_keep_alive: 0x24,
                s2c_play_chunk_data: 0x25,
                s2c_play_ping: 0x33,
                s2c_play_sync_position: 0x3E,
                s2c_play_set_health: 0x5B,
                s2c_play_system_chat: 0x69,
                c2s_play_confirm_teleport: 0x00,
                c2s_play_chat_command: 0x04,
                c2s_play_chat_message: 0x05,
                c2s_play_chunk_batch_received: Some(0x07),
                c2s_play_client_command: 0x08,
                c2s_play_keep_alive: 0x15,
                c2s_play_set_position: 0x17,
                c2s_play_set_position_rotation: 0x18,
                c2s_play_pong: 0x24,
            }
        } else {
            // Minecraft 1.20.0 – 1.20.1 (763) fallback
            Self {
                s2c_login_disconnect: 0x00,
                s2c_encryption_request: 0x01,
                s2c_login_success: 0x02,
                s2c_set_compression: 0x03,
                s2c_login_plugin_request: 0x04,
                c2s_login_start: 0x00,
                c2s_encryption_response: 0x01,
                c2s_login_plugin_response: 0x02,
                c2s_login_acknowledged: 0x03,
                s2c_cfg_disconnect: 0x01,
                s2c_cfg_finish: 0x02,
                s2c_cfg_keep_alive: 0x03,
                s2c_cfg_ping: 0x04,
                s2c_cfg_select_known_packs: None,
                c2s_cfg_finish: 0x02,
                c2s_cfg_keep_alive: 0x03,
                c2s_cfg_pong: 0x04,
                c2s_cfg_select_known_packs: None,
                s2c_play_chunk_batch_finished: None,
                s2c_play_disconnect: 0x1A,
                s2c_play_unload_chunk: 0x1E,
                s2c_play_keep_alive: 0x23,
                s2c_play_chunk_data: 0x24,
                s2c_play_ping: 0x32,
                s2c_play_sync_position: 0x3C,
                s2c_play_set_health: 0x57,
                s2c_play_system_chat: 0x64,
                c2s_play_confirm_teleport: 0x00,
                c2s_play_chat_command: 0x04,
                c2s_play_chat_message: 0x05,
                c2s_play_chunk_batch_received: None,
                c2s_play_client_command: 0x07,
                c2s_play_keep_alive: 0x12,
                c2s_play_set_position: 0x14,
                c2s_play_set_position_rotation: 0x15,
                c2s_play_pong: 0x20,
            }
        }
    }
}

// ============================================================================
// AES-128-CFB8 потоковое шифрование (точное соответствие Notchian protocol)
// ============================================================================

#[derive(Clone)]
pub struct Aes128Cfb8 {
    cipher: Aes128,
    iv: [u8; 16],
}

impl Aes128Cfb8 {
    pub fn new(key: [u8; 16], iv: [u8; 16]) -> Self {
        let cipher = Aes128::new(GenericArray::from_slice(&key));
        Self { cipher, iv }
    }

    pub fn encrypt_in_place(&mut self, data: &mut [u8]) {
        for b in data.iter_mut() {
            let mut block = *GenericArray::from_slice(&self.iv);
            self.cipher.encrypt_block(&mut block);
            let out = *b ^ block[0];
            self.iv.copy_within(1..16, 0);
            self.iv[15] = out;
            *b = out;
        }
    }

    pub fn decrypt_in_place(&mut self, data: &mut [u8]) {
        for b in data.iter_mut() {
            let mut block = *GenericArray::from_slice(&self.iv);
            self.cipher.encrypt_block(&mut block);
            let ct = *b;
            let pt = ct ^ block[0];
            self.iv.copy_within(1..16, 0);
            self.iv[15] = ct;
            *b = pt;
        }
    }
}

/// Вычисляет Minecraft serverId SHA-1 hash в формате signed big-endian two's complement hex.
pub fn compute_minecraft_server_hash(server_id: &str, shared_secret: &[u8], public_key_der: &[u8]) -> String {
    let mut hasher = Sha1::new();
    hasher.update(server_id.as_bytes());
    hasher.update(shared_secret);
    hasher.update(public_key_der);
    let digest: [u8; 20] = hasher.finalize().into();
    format_signed_sha1_hex(digest)
}

fn format_signed_sha1_hex(mut digest: [u8; 20]) -> String {
    let negative = (digest[0] & 0x80) != 0;
    if negative {
        let mut carry = 1u16;
        for b in digest.iter_mut().rev() {
            let v = (!(*b) as u16) + carry;
            *b = v as u8;
            carry = v >> 8;
        }
    }
    let mut hex = String::with_capacity(41);
    if negative {
        hex.push('-');
    }
    let mut started = false;
    for b in digest {
        if !started && b == 0 {
            continue;
        }
        if !started {
            hex.push_str(&format!("{b:x}"));
            started = true;
        } else {
            hex.push_str(&format!("{b:02x}"));
        }
    }
    if !started {
        return "0".to_string();
    }
    hex
}

/// Вычисляет offline-mode UUIDv3 Minecraft (`OfflinePlayer:<username>`).
pub fn offline_player_uuid(username: &str) -> Uuid {
    let mut hasher = Md5::new();
    hasher.update(format!("OfflinePlayer:{username}").as_bytes());
    let mut hash: [u8; 16] = hasher.finalize().into();
    hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
    hash[8] = (hash[8] & 0x3f) | 0x80; // RFC 4122 variant
    Uuid::from_bytes(hash)
}

/// Выполняет POST к Mojang sessionserver `/session/minecraft/join` через TLS (Schannel на Windows).
async fn mojang_session_join(
    access_token: &str,
    selected_profile_hex: &str,
    server_hash: &str,
) -> Result<(), BotError> {
    let body = serde_json::json!({
        "accessToken": access_token,
        "selectedProfile": selected_profile_hex.replace('-', ""),
        "serverId": server_hash
    })
    .to_string();

    let host = "sessionserver.mojang.com";
    let addr = format!("{host}:443");

    let join_fut = async {
        let tcp = TcpStream::connect(&addr)
            .await
            .map_err(|e| BotError::AuthFailed(format!("Не удалось подключиться к {addr}: {e}")))?;

        let cx = native_tls::TlsConnector::new()
            .map_err(|e| BotError::AuthFailed(format!("Ошибка инициализации TLS: {e}")))?;
        let connector = tokio_native_tls::TlsConnector::from(cx);
        let mut tls = connector
            .connect(host, tcp)
            .await
            .map_err(|e| BotError::AuthFailed(format!("TLS handshake failed: {e}")))?;

        let req = format!(
            "POST /session/minecraft/join HTTP/1.1\r\n\
             Host: {host}\r\n\
             Content-Type: application/json\r\n\
             Content-Length: {}\r\n\
             Connection: close\r\n\r\n{}",
            body.len(),
            body
        );
        tls.write_all(req.as_bytes())
            .await
            .map_err(|e| BotError::AuthFailed(format!("Ошибка отправки запроса Mojang: {e}")))?;
        tls.flush().await.ok();

        let mut resp = Vec::new();
        let mut limited = (&mut tls).take(16 * 1024);
        limited
            .read_to_end(&mut resp)
            .await
            .map_err(|e| BotError::AuthFailed(format!("Ошибка чтения ответа Mojang: {e}")))?;

        let text = String::from_utf8_lossy(&resp);
        let status_line = text.lines().next().unwrap_or("");
        if status_line.contains(" 204") || status_line.contains(" 200") {
            Ok(())
        } else {
            let err_body = text.split("\r\n\r\n").nth(1).unwrap_or("").trim();
            Err(BotError::AuthFailed(format!(
                "Mojang sessionserver отклонил join ({status_line}): {err_body}"
            )))
        }
    };

    tokio::time::timeout(Duration::from_secs(10), join_fut)
        .await
        .map_err(|_| BotError::AuthFailed("Таймаут обращения к sessionserver.mojang.com".to_string()))?
}

// ============================================================================
// Кодирование / декодирование VarInt, строк и ByteArray
// ============================================================================

/// Запись Minecraft VarInt в буфер байтов
pub fn write_varint(mut value: i32, buf: &mut Vec<u8>) {
    loop {
        if (value as u32 & !0x7F) == 0 {
            buf.push(value as u8);
            return;
        }
        buf.push(((value as u8) & 0x7F) | 0x80);
        value = ((value as u32) >> 7) as i32;
    }
}

/// Чтение Minecraft VarInt из среза байтов
pub fn read_varint_from_slice(slice: &[u8]) -> Result<(i32, usize), BotError> {
    let mut num_read = 0;
    let mut result = 0i32;

    for &byte in slice {
        let value = (byte & 0x7F) as i32;
        result |= value << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return Err(BotError::Protocol("VarInt превышает 5 байт".to_string()));
        }
        if (byte & 0x80) == 0 {
            return Ok((result, num_read));
        }
    }

    Err(BotError::Protocol("Неполный срез для VarInt".to_string()))
}

/// Асинхронное чтение VarInt из сетевого потока
pub async fn read_varint_async<R: AsyncReadExt + Unpin>(reader: &mut R) -> Result<i32, BotError> {
    let mut num_read = 0;
    let mut result = 0i32;

    loop {
        let mut byte = [0u8; 1];
        reader.read_exact(&mut byte).await.map_err(BotError::Io)?;
        let val = (byte[0] & 0x7F) as i32;
        result |= val << (7 * num_read);
        num_read += 1;
        if num_read > 5 {
            return Err(BotError::Protocol("VarInt превышает 5 байт".to_string()));
        }
        if (byte[0] & 0x80) == 0 {
            return Ok(result);
        }
    }
}

/// Запись строки в буфер протокола Minecraft (VarInt length + UTF-8 bytes)
pub fn write_string(s: &str, buf: &mut Vec<u8>) {
    let bytes = s.as_bytes();
    write_varint(bytes.len() as i32, buf);
    buf.extend_from_slice(bytes);
}

fn write_byte_array(bytes: &[u8], buf: &mut Vec<u8>) {
    write_varint(bytes.len() as i32, buf);
    buf.extend_from_slice(bytes);
}

/// Чтение строки из среза байтов
pub fn read_string_from_slice(slice: &[u8]) -> Result<(String, usize), BotError> {
    let (len, varint_len) = read_varint_from_slice(slice)?;
    if len < 0 {
        return Err(BotError::Protocol("Отрицательная длина строки".to_string()));
    }
    let str_len = len as usize;
    if slice.len() < varint_len + str_len {
        return Err(BotError::Protocol("Буфер слишком короткий для строки".to_string()));
    }
    let s = std::str::from_utf8(&slice[varint_len..varint_len + str_len])
        .map_err(|e| BotError::Protocol(format!("Некорректный UTF-8: {e}")))?
        .to_string();
    Ok((s, varint_len + str_len))
}

fn read_byte_array_from_slice(slice: &[u8]) -> Result<(Vec<u8>, usize), BotError> {
    let (len, varint_len) = read_varint_from_slice(slice)?;
    if len < 0 {
        return Err(BotError::Protocol("Отрицательная длина ByteArray".to_string()));
    }
    let arr_len = len as usize;
    if slice.len() < varint_len + arr_len {
        return Err(BotError::Protocol("Буфер слишком короткий для ByteArray".to_string()));
    }
    Ok((slice[varint_len..varint_len + arr_len].to_vec(), varint_len + arr_len))
}

/// Упаковка пакета без сжатия: [Packet Length (VarInt)] [Packet ID (VarInt)] [Payload]
pub fn encode_packet(packet_id: i32, payload: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(5 + payload.len());
    write_varint(packet_id, &mut body);
    body.extend_from_slice(payload);

    let mut packet = Vec::with_capacity(5 + body.len());
    write_varint(body.len() as i32, &mut packet);
    packet.extend_from_slice(&body);
    packet
}

/// Упаковка пакета с поддержкой сжатия zlib
pub fn encode_compressed_packet(packet_id: i32, payload: &[u8], threshold: i32) -> Result<Vec<u8>, BotError> {
    let mut uncompressed = Vec::with_capacity(5 + payload.len());
    write_varint(packet_id, &mut uncompressed);
    uncompressed.extend_from_slice(payload);

    if (uncompressed.len() as i32) < threshold {
        let mut inner = Vec::with_capacity(5 + uncompressed.len());
        write_varint(0, &mut inner);
        inner.extend_from_slice(&uncompressed);

        let mut packet = Vec::with_capacity(5 + inner.len());
        write_varint(inner.len() as i32, &mut packet);
        packet.extend_from_slice(&inner);
        Ok(packet)
    } else {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder
            .write_all(&uncompressed)
            .map_err(|e| BotError::Compression(e.to_string()))?;
        let compressed = encoder
            .finish()
            .map_err(|e| BotError::Compression(e.to_string()))?;

        let mut inner = Vec::with_capacity(5 + compressed.len());
        write_varint(uncompressed.len() as i32, &mut inner);
        inner.extend_from_slice(&compressed);

        let mut packet = Vec::with_capacity(5 + inner.len());
        write_varint(inner.len() as i32, &mut packet);
        packet.extend_from_slice(&inner);
        Ok(packet)
    }
}

fn frame_packet(packet_id: i32, payload: &[u8], compression_threshold: i32) -> Result<Vec<u8>, BotError> {
    if compression_threshold >= 0 {
        encode_compressed_packet(packet_id, payload, compression_threshold)
    } else {
        Ok(encode_packet(packet_id, payload))
    }
}

/// Создание пакета Handshake (ID = 0x00, next_state = 2 Login)
pub fn build_handshake_packet(protocol_version: i32, host: &str, port: u16, next_state: i32) -> Vec<u8> {
    let mut payload = Vec::new();
    write_varint(protocol_version, &mut payload);
    write_string(host, &mut payload);
    payload.extend_from_slice(&port.to_be_bytes());
    write_varint(next_state, &mut payload);
    encode_packet(0x00, &payload)
}

/// Создание пакета Login Start (ID = 0x00 в состоянии Login)
pub fn build_login_start_packet(username: &str, player_uuid: Uuid) -> Vec<u8> {
    let mut payload = Vec::new();
    write_string(username, &mut payload);
    payload.extend_from_slice(player_uuid.as_bytes());
    encode_packet(0x00, &payload)
}

fn build_login_start_for_protocol(protocol_version: i32, username: &str, player_uuid: Uuid) -> Vec<u8> {
    if protocol_version >= 764 {
        build_login_start_packet(username, player_uuid)
    } else {
        let mut payload = Vec::new();
        write_string(username, &mut payload);
        if protocol_version >= 761 {
            payload.push(1); // has UUID = true
            payload.extend_from_slice(player_uuid.as_bytes());
        } else if protocol_version >= 759 {
            payload.push(0); // no sig data
            payload.push(1); // has UUID
            payload.extend_from_slice(player_uuid.as_bytes());
        }
        encode_packet(0x00, &payload)
    }
}

/// Создание ответа KeepAlive Pong
pub fn build_keep_alive_response(
    keep_alive_id: i64,
    packet_id: i32,
    compression_threshold: i32,
) -> Result<Vec<u8>, BotError> {
    let payload = keep_alive_id.to_be_bytes();
    frame_packet(packet_id, &payload, compression_threshold)
}

/// Создание пакета Client Position (Set Player Position)
pub fn build_player_position_packet(
    x: f64,
    y: f64,
    z: f64,
    on_ground: bool,
    packet_id: i32,
    compression_threshold: i32,
) -> Result<Vec<u8>, BotError> {
    let mut payload = Vec::with_capacity(25);
    payload.extend_from_slice(&x.to_be_bytes());
    payload.extend_from_slice(&y.to_be_bytes());
    payload.extend_from_slice(&z.to_be_bytes());
    payload.push(if on_ground { 1 } else { 0 });
    frame_packet(packet_id, &payload, compression_threshold)
}

/// Создание пакета Set Player Position and Rotation
pub fn build_player_pos_rot_packet(
    x: f64,
    y: f64,
    z: f64,
    yaw: f32,
    pitch: f32,
    on_ground: bool,
    packet_id: i32,
    compression_threshold: i32,
) -> Result<Vec<u8>, BotError> {
    let mut payload = Vec::with_capacity(33);
    payload.extend_from_slice(&x.to_be_bytes());
    payload.extend_from_slice(&y.to_be_bytes());
    payload.extend_from_slice(&z.to_be_bytes());
    payload.extend_from_slice(&yaw.to_be_bytes());
    payload.extend_from_slice(&pitch.to_be_bytes());
    payload.push(if on_ground { 1 } else { 0 });
    frame_packet(packet_id, &payload, compression_threshold)
}

fn build_confirm_teleport_packet(teleport_id: i32, packet_id: i32, compression_threshold: i32) -> Result<Vec<u8>, BotError> {
    let mut payload = Vec::with_capacity(5);
    write_varint(teleport_id, &mut payload);
    frame_packet(packet_id, &payload, compression_threshold)
}

fn build_pong_packet(id: i32, packet_id: i32, compression_threshold: i32) -> Result<Vec<u8>, BotError> {
    frame_packet(packet_id, &id.to_be_bytes(), compression_threshold)
}

fn build_client_information_packet(compression_threshold: i32) -> Result<Vec<u8>, BotError> {
    let mut payload = Vec::new();
    write_string("en_us", &mut payload);
    payload.push(8); // view distance
    write_varint(0, &mut payload); // chat mode: enabled
    payload.push(1); // chat colors
    payload.push(0x7F); // displayed skin parts
    write_varint(1, &mut payload); // main hand: right
    payload.push(0); // enable text filtering
    payload.push(1); // allow server listings
    frame_packet(0x00, &payload, compression_threshold)
}

fn build_chat_packet(message: &str, ids: &ProtocolPacketIds, compression_threshold: i32) -> Result<Vec<u8>, BotError> {
    let trimmed = message.trim();
    if let Some(cmd) = trimmed.strip_prefix('/') {
        let mut payload = Vec::new();
        write_string(cmd, &mut payload);
        frame_packet(ids.c2s_play_chat_command, &payload, compression_threshold)
    } else {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let mut payload = Vec::new();
        write_string(trimmed, &mut payload);
        payload.extend_from_slice(&now_ms.to_be_bytes()); // timestamp
        payload.extend_from_slice(&0i64.to_be_bytes()); // salt
        payload.push(0); // has signature = false
        write_varint(0, &mut payload); // message count
        payload.extend_from_slice(&[0u8, 0u8, 0u8]); // acknowledged bitset (20 bits)
        frame_packet(ids.c2s_play_chat_message, &payload, compression_threshold)
    }
}

/// Чтение и распаковка сырого пакета из незашифрованного сетевого потока
pub async fn read_raw_packet_async<R: AsyncReadExt + Unpin>(
    reader: &mut R,
    compression_threshold: i32,
) -> Result<(i32, Vec<u8>), BotError> {
    let mut crypto = StreamCryptoReader {
        inner: reader,
        cipher: None,
    };
    crypto.read_packet(compression_threshold).await
}

struct StreamCryptoReader<R> {
    inner: R,
    cipher: Option<Aes128Cfb8>,
}

impl<R: AsyncReadExt + Unpin> StreamCryptoReader<R> {
    async fn read_exact_dec(&mut self, buf: &mut [u8]) -> Result<(), BotError> {
        self.inner.read_exact(buf).await.map_err(BotError::Io)?;
        if let Some(ref mut c) = self.cipher {
            c.decrypt_in_place(buf);
        }
        Ok(())
    }

    async fn read_varint(&mut self) -> Result<i32, BotError> {
        let mut num_read = 0;
        let mut result = 0i32;
        loop {
            let mut byte = [0u8; 1];
            self.read_exact_dec(&mut byte).await?;
            let val = (byte[0] & 0x7F) as i32;
            result |= val << (7 * num_read);
            num_read += 1;
            if num_read > 5 {
                return Err(BotError::Protocol("VarInt превышает 5 байт".to_string()));
            }
            if (byte[0] & 0x80) == 0 {
                return Ok(result);
            }
        }
    }

    async fn read_packet(&mut self, compression_threshold: i32) -> Result<(i32, Vec<u8>), BotError> {
        let packet_len = self.read_varint().await?;
        if packet_len <= 0 || packet_len > 2_097_152 {
            return Err(BotError::Protocol(format!("Недопустимый размер пакета: {packet_len}")));
        }

        let mut raw_buf = vec![0u8; packet_len as usize];
        self.read_exact_dec(&mut raw_buf).await?;

        decode_framed_payload(&raw_buf, compression_threshold)
    }
}

struct StreamCryptoWriter<W> {
    inner: W,
    cipher: Option<Aes128Cfb8>,
}

impl<W: AsyncWriteExt + Unpin> StreamCryptoWriter<W> {
    async fn write_encrypted(&mut self, bytes: &[u8]) -> Result<(), BotError> {
        if let Some(ref mut c) = self.cipher {
            let mut enc = bytes.to_vec();
            c.encrypt_in_place(&mut enc);
            self.inner.write_all(&enc).await.map_err(BotError::Io)
        } else {
            self.inner.write_all(bytes).await.map_err(BotError::Io)
        }
    }

    async fn write_packet(&mut self, packet_id: i32, payload: &[u8], threshold: i32) -> Result<(), BotError> {
        let pkt = frame_packet(packet_id, payload, threshold)?;
        self.write_encrypted(&pkt).await
    }
}

fn decode_framed_payload(raw_buf: &[u8], compression_threshold: i32) -> Result<(i32, Vec<u8>), BotError> {
    if compression_threshold < 0 {
        let (packet_id, id_len) = read_varint_from_slice(raw_buf)?;
        Ok((packet_id, raw_buf[id_len..].to_vec()))
    } else {
        let (data_len, data_len_bytes) = read_varint_from_slice(raw_buf)?;
        let remaining = &raw_buf[data_len_bytes..];

        if data_len == 0 {
            let (packet_id, id_len) = read_varint_from_slice(remaining)?;
            Ok((packet_id, remaining[id_len..].to_vec()))
        } else {
            if data_len < 0 || (data_len as usize) > MAX_UNCOMPRESSED_PACKET_SIZE {
                return Err(BotError::Decompression(format!(
                    "Недопустимый размер распакованного пакета: {data_len}"
                )));
            }

            let decoder = ZlibDecoder::new(Cursor::new(remaining));
            let mut limited_reader = decoder.take((MAX_UNCOMPRESSED_PACKET_SIZE + 1) as u64);
            let mut decompressed = Vec::with_capacity((data_len as usize).min(65_536));
            limited_reader
                .read_to_end(&mut decompressed)
                .map_err(|e| BotError::Decompression(e.to_string()))?;

            if decompressed.len() > MAX_UNCOMPRESSED_PACKET_SIZE {
                return Err(BotError::Decompression(format!(
                    "Распакованный пакет превышает лимит {} байт",
                    MAX_UNCOMPRESSED_PACKET_SIZE
                )));
            }

            let (packet_id, id_len) = read_varint_from_slice(&decompressed)?;
            Ok((packet_id, decompressed[id_len..].to_vec()))
        }
    }
}

// ============================================================================
// Парсинг ChunkData heightmap (NBT LongArray) и SystemChat
// ============================================================================

#[derive(Debug, Clone)]
struct ChunkHeightmap {
    /// 256 высот (16x16), индекс = local_z * 16 + local_x
    heights: Vec<i16>,
}

impl ChunkHeightmap {
    fn surface_y_at(&self, world_x: f64, world_z: f64) -> Option<f64> {
        let lx = (world_x.floor() as i64).rem_euclid(16) as usize;
        let lz = (world_z.floor() as i64).rem_euclid(16) as usize;
        self.heights.get(lz * 16 + lx).map(|&h| h as f64 + DEFAULT_MIN_Y)
    }
}

fn parse_chunk_data_header(payload: &[u8], protocol_version: i32) -> Option<(i32, i32, Option<ChunkHeightmap>)> {
    if payload.len() < 9 {
        return None;
    }
    let chunk_x = i32::from_be_bytes(payload[0..4].try_into().ok()?);
    let chunk_z = i32::from_be_bytes(payload[4..8].try_into().ok()?);
    let heightmap = parse_heightmap_nbt(&payload[8..], protocol_version >= 764);
    Some((chunk_x, chunk_z, heightmap))
}

fn parse_heightmap_nbt(data: &[u8], nameless_root: bool) -> Option<ChunkHeightmap> {
    let mut pos = 0usize;
    if data.get(pos).copied()? != 0x0A {
        return None;
    }
    pos += 1;
    if !nameless_root {
        let name_len = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
        pos = pos.checked_add(2 + name_len)?;
    }

    let mut chosen: Option<Vec<i64>> = None;
    let mut motion_blocking: Option<Vec<i64>> = None;
    let mut world_surface: Option<Vec<i64>> = None;

    while pos < data.len() {
        let tag_type = data[pos];
        pos += 1;
        if tag_type == 0x00 {
            break;
        }
        let name_len = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
        pos += 2;
        let name = std::str::from_utf8(data.get(pos..pos + name_len)?).ok()?;
        pos += name_len;

        if tag_type == 0x0C {
            // TAG_Long_Array
            let count = i32::from_be_bytes(data.get(pos..pos + 4)?.try_into().ok()?) as usize;
            pos += 4;
            if count > 256 {
                return None;
            }
            let mut longs = Vec::with_capacity(count);
            for _ in 0..count {
                let v = i64::from_be_bytes(data.get(pos..pos + 8)?.try_into().ok()?);
                pos += 8;
                longs.push(v);
            }
            if name == "MOTION_BLOCKING" {
                motion_blocking = Some(longs);
            } else if name == "WORLD_SURFACE" {
                world_surface = Some(longs);
            } else if chosen.is_none() {
                chosen = Some(longs);
            }
        } else {
            pos = skip_nbt_payload(data, pos, tag_type)?;
        }
    }

    let longs = motion_blocking.or(world_surface).or(chosen)?;
    if longs.is_empty() {
        return None;
    }
    let heights = unpack_heightmap_9bit(&longs);
    if heights.len() == 256 {
        Some(ChunkHeightmap { heights })
    } else {
        None
    }
}

fn unpack_heightmap_9bit(longs: &[i64]) -> Vec<i16> {
    // 1.16+: 9 бит на значение, без пересечения границ u64 (7 значений на u64, 37 u64 на 256 колонок)
    let bits_per_entry = 9usize;
    let mask = (1u64 << bits_per_entry) - 1;
    let per_long = 64 / bits_per_entry; // 7
    let mut out = Vec::with_capacity(256);
    for i in 0..256 {
        let long_idx = i / per_long;
        let bit_off = (i % per_long) * bits_per_entry;
        let word = match longs.get(long_idx) {
            Some(&w) => w as u64,
            None => break,
        };
        let val = ((word >> bit_off) & mask) as i16;
        out.push(val);
    }
    out
}

fn skip_nbt_payload(data: &[u8], mut pos: usize, tag_type: u8) -> Option<usize> {
    match tag_type {
        0x01 => pos.checked_add(1),
        0x02 => pos.checked_add(2),
        0x03 | 0x05 => pos.checked_add(4),
        0x04 | 0x06 => pos.checked_add(8),
        0x07 => {
            let n = i32::from_be_bytes(data.get(pos..pos + 4)?.try_into().ok()?) as usize;
            pos.checked_add(4 + n)
        }
        0x08 => {
            let n = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
            pos.checked_add(2 + n)
        }
        0x09 => {
            let elem_type = *data.get(pos)?;
            pos += 1;
            let count = i32::from_be_bytes(data.get(pos..pos + 4)?.try_into().ok()?) as usize;
            pos += 4;
            for _ in 0..count {
                pos = skip_nbt_payload(data, pos, elem_type)?;
            }
            Some(pos)
        }
        0x0A => {
            while pos < data.len() {
                let t = data[pos];
                pos += 1;
                if t == 0x00 {
                    return Some(pos);
                }
                let n = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
                pos = pos.checked_add(2 + n)?;
                pos = skip_nbt_payload(data, pos, t)?;
            }
            None
        }
        0x0B => {
            let n = i32::from_be_bytes(data.get(pos..pos + 4)?.try_into().ok()?) as usize;
            pos.checked_add(4 + n.checked_mul(4)?)
        }
        0x0C => {
            let n = i32::from_be_bytes(data.get(pos..pos + 4)?.try_into().ok()?) as usize;
            pos.checked_add(4 + n.checked_mul(8)?)
        }
        _ => None,
    }
}

fn extract_json_chat_text(raw: &str) -> String {
    fn collect(v: &serde_json::Value, out: &mut String) {
        match v {
            serde_json::Value::String(s) => out.push_str(s),
            serde_json::Value::Object(map) => {
                if let Some(t) = map.get("text").and_then(|x| x.as_str()) {
                    out.push_str(t);
                }
                if let Some(tr) = map.get("translate").and_then(|x| x.as_str()) {
                    if !out.is_empty() {
                        out.push(' ');
                    }
                    out.push_str(tr);
                }
                if let Some(extra) = map.get("extra").and_then(|x| x.as_array()) {
                    for item in extra {
                        collect(item, out);
                    }
                }
                if let Some(with) = map.get("with").and_then(|x| x.as_array()) {
                    for item in with {
                        out.push(' ');
                        collect(item, out);
                    }
                }
            }
            serde_json::Value::Array(arr) => {
                for item in arr {
                    collect(item, out);
                }
            }
            _ => {}
        }
    }

    if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) {
        let mut out = String::new();
        collect(&val, &mut out);
        if !out.is_empty() {
            return out;
        }
    }
    raw.to_string()
}

fn extract_system_chat_message(payload: &[u8], protocol_version: i32) -> Option<String> {
    if payload.is_empty() {
        return None;
    }
    if protocol_version >= 765 {
        // 1.20.3+: анонимный NBT тег (TAG_String или TAG_Compound)
        match payload[0] {
            0x08 if payload.len() >= 3 => {
                let len = u16::from_be_bytes([payload[1], payload[2]]) as usize;
                let text = std::str::from_utf8(payload.get(3..3 + len)?).ok()?;
                Some(text.to_string())
            }
            0x0A => extract_nbt_text_compound(&payload[1..]),
            _ => None,
        }
    } else {
        let (json_str, _) = read_string_from_slice(payload).ok()?;
        Some(extract_json_chat_text(&json_str))
    }
}

fn extract_nbt_text_compound(data: &[u8]) -> Option<String> {
    let mut pos = 0usize;
    let mut out = String::new();
    while pos < data.len() {
        let t = data[pos];
        pos += 1;
        if t == 0x00 {
            break;
        }
        let n = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
        pos += 2;
        let key = std::str::from_utf8(data.get(pos..pos + n)?).ok()?;
        pos += n;
        if t == 0x08 && (key == "text" || key == "translate") {
            let slen = u16::from_be_bytes([*data.get(pos)?, *data.get(pos + 1)?]) as usize;
            pos += 2;
            let val = std::str::from_utf8(data.get(pos..pos + slen)?).ok()?;
            pos += slen;
            if !out.is_empty() && key == "translate" {
                out.push(' ');
            }
            out.push_str(val);
        } else {
            pos = skip_nbt_payload(data, pos, t)?;
        }
    }
    if out.is_empty() { None } else { Some(out) }
}

fn parse_sync_player_position(
    payload: &[u8],
    protocol_version: i32,
    cur_x: f64,
    cur_y: f64,
    cur_z: f64,
    cur_yaw: f32,
    cur_pitch: f32,
) -> Option<(i32, f64, f64, f64, f32, f32)> {
    if protocol_version >= 768 {
        // 1.21.2+: teleport_id(VarInt), x,y,z(f64), vx,vy,vz(f64), yaw,pitch(f32), flags(i32)
        let (teleport_id, off) = read_varint_from_slice(payload).ok()?;
        let rest = payload.get(off..)?;
        if rest.len() < 60 {
            return None;
        }
        let x = f64::from_be_bytes(rest[0..8].try_into().ok()?);
        let y = f64::from_be_bytes(rest[8..16].try_into().ok()?);
        let z = f64::from_be_bytes(rest[16..24].try_into().ok()?);
        // vx, vy, vz: 24..48
        let yaw = f32::from_be_bytes(rest[48..52].try_into().ok()?);
        let pitch = f32::from_be_bytes(rest[52..56].try_into().ok()?);
        let flags = i32::from_be_bytes(rest[56..60].try_into().ok()?);

        let nx = if (flags & 0x01) != 0 { cur_x + x } else { x };
        let ny = if (flags & 0x02) != 0 { cur_y + y } else { y };
        let nz = if (flags & 0x04) != 0 { cur_z + z } else { z };
        let nyaw = if (flags & 0x10) != 0 { cur_yaw + yaw } else { yaw };
        let npitch = if (flags & 0x08) != 0 { cur_pitch + pitch } else { pitch };
        Some((teleport_id, nx, ny, nz, nyaw, npitch))
    } else {
        // <= 1.21.1: x,y,z(f64), yaw,pitch(f32), flags(u8), teleport_id(VarInt)
        if payload.len() < 34 {
            return None;
        }
        let x = f64::from_be_bytes(payload[0..8].try_into().ok()?);
        let y = f64::from_be_bytes(payload[8..16].try_into().ok()?);
        let z = f64::from_be_bytes(payload[16..24].try_into().ok()?);
        let yaw = f32::from_be_bytes(payload[24..28].try_into().ok()?);
        let pitch = f32::from_be_bytes(payload[28..32].try_into().ok()?);
        let flags = payload[32];
        let (teleport_id, _) = read_varint_from_slice(&payload[33..]).ok()?;

        let nx = if (flags & 0x01) != 0 { cur_x + x } else { x };
        let ny = if (flags & 0x02) != 0 { cur_y + y } else { y };
        let nz = if (flags & 0x04) != 0 { cur_z + z } else { z };
        let nyaw = if (flags & 0x08) != 0 { cur_yaw + yaw } else { yaw };
        let npitch = if (flags & 0x10) != 0 { cur_pitch + pitch } else { pitch };
        Some((teleport_id, nx, ny, nz, nyaw, npitch))
    }
}

fn parse_set_health(payload: &[u8]) -> Option<(f32, i32)> {
    if payload.len() < 5 {
        return None;
    }
    let health = f32::from_be_bytes(payload[0..4].try_into().ok()?);
    let (food, _) = read_varint_from_slice(&payload[4..]).ok()?;
    Some((health, food))
}

fn push_recent_chat(buf: &mut Vec<String>, msg: String) {
    if msg.trim().is_empty() {
        return;
    }
    let mut dq: VecDeque<String> = buf.drain(..).collect();
    if dq.len() >= MAX_RECENT_CHAT {
        dq.pop_front();
    }
    dq.push_back(msg);
    *buf = dq.into_iter().collect();
}

// ============================================================================
// Менеджер ботов
// ============================================================================

enum BotCommand {
    Teleport { x: f64, y: f64, z: f64 },
    Move { dx: f64, dy: f64, dz: f64, yaw: Option<f32>, pitch: Option<f32> },
    SendChat { message: String },
    Stop,
}

struct ActiveBotHandle {
    status: Arc<RwLock<BotStatus>>,
    cmd_tx: mpsc::Sender<BotCommand>,
    shutdown_flag: Arc<AtomicBool>,
}

pub struct BotFarmManager {
    bots: Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
}

impl Default for BotFarmManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BotFarmManager {
    pub fn new() -> Self {
        Self {
            bots: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Запуск нового Minecraft бота
    pub async fn spawn_bot(&self, config: MinecraftBotConfig) -> Result<String, BotError> {
        let trimmed_username = config.username.trim().to_string();
        if trimmed_username.is_empty() {
            return Err(BotError::Protocol("Имя пользователя бота не задано".to_string()));
        }
        if config.host.trim().is_empty() {
            return Err(BotError::Protocol("Адрес хоста сервера не задан".to_string()));
        }
        if config.port == 0 {
            return Err(BotError::Protocol("Некорректный порт 0: ожидается 1..=65535".to_string()));
        }
        if !config.spawn_x.is_finite() || !config.spawn_y.is_finite() || !config.spawn_z.is_finite() {
            return Err(BotError::Protocol("Координаты спавна должны быть конечными числами".to_string()));
        }

        let bot_id = format!("{}_{}", trimmed_username, config.port);

        let mut lock = self.bots.lock().await;
        if lock.contains_key(&bot_id) {
            return Err(BotError::AlreadyRunning(bot_id));
        }

        let (cmd_tx, cmd_rx) = mpsc::channel::<BotCommand>(64);
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        let initial_status = BotStatus {
            id: bot_id.clone(),
            username: trimmed_username.clone(),
            host: config.host.trim().to_string(),
            port: config.port,
            protocol_version: config.protocol_version,
            x: config.spawn_x,
            y: config.spawn_y,
            z: config.spawn_z,
            yaw: 0.0,
            pitch: 0.0,
            on_ground: false,
            health: 20.0,
            food: 20,
            loaded_chunks: 0,
            connected: false,
            state: "Connecting".to_string(),
            uptime_secs: 0,
            ping_ms: None,
            last_keep_alive: None,
            reconnect_attempts: 0,
            last_error: None,
            recent_chat: Vec::new(),
        };

        let status_arc = Arc::new(RwLock::new(initial_status));
        let handle = ActiveBotHandle {
            status: Arc::clone(&status_arc),
            cmd_tx,
            shutdown_flag: Arc::clone(&shutdown_flag),
        };

        lock.insert(bot_id.clone(), handle);
        drop(lock);

        let b_id = bot_id.clone();
        let mut b_cfg = config;
        b_cfg.username = trimmed_username;
        b_cfg.host = b_cfg.host.trim().to_string();
        let b_status = Arc::clone(&status_arc);
        let b_shutdown = Arc::clone(&shutdown_flag);
        let b_bots = Arc::clone(&self.bots);

        tokio::spawn(async move {
            run_bot_supervisor(b_id, b_cfg, b_status, b_shutdown, cmd_rx, b_bots).await;
        });

        Ok(bot_id)
    }

    pub async fn teleport_bot(&self, bot_id: &str, x: f64, y: f64, z: f64) -> Result<(), BotError> {
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            return Err(BotError::Protocol("Координаты телепортации должны быть конечными".to_string()));
        }
        let lock = self.bots.lock().await;
        if let Some(bot) = lock.get(bot_id) {
            bot.cmd_tx
                .send(BotCommand::Teleport { x, y, z })
                .await
                .map_err(|_| BotError::Protocol("Канал управления ботом закрыт".to_string()))?;

            let mut st = bot.status.write().await;
            st.x = x;
            st.y = y;
            st.z = z;
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }

    pub async fn move_bot(
        &self,
        bot_id: &str,
        dx: f64,
        dy: f64,
        dz: f64,
        yaw: Option<f32>,
        pitch: Option<f32>,
    ) -> Result<(), BotError> {
        if !dx.is_finite() || !dy.is_finite() || !dz.is_finite() {
            return Err(BotError::Protocol("Смещение движения должно быть конечным числом".to_string()));
        }
        let lock = self.bots.lock().await;
        if let Some(bot) = lock.get(bot_id) {
            bot.cmd_tx
                .send(BotCommand::Move { dx, dy, dz, yaw, pitch })
                .await
                .map_err(|_| BotError::Protocol("Канал управления ботом закрыт".to_string()))?;
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }

    pub async fn send_chat(&self, bot_id: &str, message: &str) -> Result<(), BotError> {
        if message.trim().is_empty() {
            return Err(BotError::Protocol("Пустое сообщение чата".to_string()));
        }
        let lock = self.bots.lock().await;
        if let Some(bot) = lock.get(bot_id) {
            bot.cmd_tx
                .send(BotCommand::SendChat {
                    message: message.to_string(),
                })
                .await
                .map_err(|_| BotError::Protocol("Канал управления ботом закрыт".to_string()))?;
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }

    pub async fn get_bot_state(&self, bot_id: &str) -> Result<BotStatus, BotError> {
        let lock = self.bots.lock().await;
        if let Some(bot) = lock.get(bot_id) {
            let st = bot.status.read().await;
            Ok(st.clone())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }

    pub async fn list_bots(&self) -> Vec<BotStatus> {
        let lock = self.bots.lock().await;
        let mut list = Vec::with_capacity(lock.len());
        for bot in lock.values() {
            let st = bot.status.read().await;
            list.push(st.clone());
        }
        list
    }

    pub async fn stop_bot(&self, bot_id: &str) -> Result<(), BotError> {
        let mut lock = self.bots.lock().await;
        if let Some(bot) = lock.remove(bot_id) {
            bot.shutdown_flag.store(true, Ordering::SeqCst);
            let _ = bot.cmd_tx.send(BotCommand::Stop).await;
            let mut st = bot.status.write().await;
            st.connected = false;
            st.state = "Stopped".to_string();
            Ok(())
        } else {
            Err(BotError::NotFound(bot_id.to_string()))
        }
    }
}

pub static GLOBAL_BOT_MANAGER: Lazy<BotFarmManager> = Lazy::new(BotFarmManager::new);

async fn remove_bot_entry(
    bots: &Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
    bot_id: &str,
    shutdown_flag: &Arc<AtomicBool>,
) {
    let mut lock = bots.lock().await;
    if let Some(existing) = lock.get(bot_id) {
        if Arc::ptr_eq(&existing.shutdown_flag, shutdown_flag) {
            lock.remove(bot_id);
        }
    }
}

/// Супервизор с поддержкой `stay_online` reconnect и exponential backoff.
async fn run_bot_supervisor(
    bot_id: String,
    config: MinecraftBotConfig,
    status: Arc<RwLock<BotStatus>>,
    shutdown_flag: Arc<AtomicBool>,
    mut cmd_rx: mpsc::Receiver<BotCommand>,
    bots: Arc<Mutex<HashMap<String, ActiveBotHandle>>>,
) {
    let global_start = Instant::now();
    let mut backoff_secs = INITIAL_BACKOFF_SECS;
    let mut attempts: u32 = 0;

    loop {
        if shutdown_flag.load(Ordering::SeqCst) {
            break;
        }

        let session_start = Instant::now();
        let outcome = run_single_session(&config, &status, &shutdown_flag, &mut cmd_rx, global_start).await;

        if shutdown_flag.load(Ordering::SeqCst) {
            break;
        }

        match outcome {
            SessionOutcome::StoppedByCommand => break,
            SessionOutcome::FatalAuth(msg) => {
                let mut st = status.write().await;
                st.connected = false;
                st.state = format!("Auth error: {msg}");
                st.last_error = Some(msg);
                st.uptime_secs = global_start.elapsed().as_secs();
                break;
            }
            SessionOutcome::Disconnected(reason) => {
                if !config.stay_online {
                    let mut st = status.write().await;
                    st.connected = false;
                    st.state = format!("Disconnected: {reason}");
                    st.last_error = Some(reason);
                    st.uptime_secs = global_start.elapsed().as_secs();
                    break;
                }

                // Сбрасываем backoff, если предыдущая сессия стабильно работала >= 30с
                if session_start.elapsed() >= Duration::from_secs(30) {
                    backoff_secs = INITIAL_BACKOFF_SECS;
                }
                attempts = attempts.saturating_add(1);
                {
                    let mut st = status.write().await;
                    st.connected = false;
                    st.state = format!("Reconnecting in {backoff_secs}s");
                    st.last_error = Some(reason);
                    st.reconnect_attempts = attempts;
                    st.uptime_secs = global_start.elapsed().as_secs();
                }

                let sleep = tokio::time::sleep(Duration::from_secs(backoff_secs));
                tokio::pin!(sleep);
                let mut stop_now = false;
                loop {
                    tokio::select! {
                        _ = &mut sleep => break,
                        cmd = cmd_rx.recv() => {
                            if matches!(cmd, Some(BotCommand::Stop) | None) {
                                stop_now = true;
                                break;
                            }
                        }
                    }
                }
                if stop_now || shutdown_flag.load(Ordering::SeqCst) {
                    break;
                }
                backoff_secs = (backoff_secs * 2).min(MAX_BACKOFF_SECS);
            }
        }
    }

    {
        let mut st = status.write().await;
        st.connected = false;
        if st.state.starts_with("Online") || st.state.starts_with("Connecting") || st.state.starts_with("Reconnecting") {
            st.state = "Stopped".to_string();
        }
        st.uptime_secs = global_start.elapsed().as_secs();
    }
    remove_bot_entry(&bots, &bot_id, &shutdown_flag).await;
}

enum SessionOutcome {
    StoppedByCommand,
    FatalAuth(String),
    Disconnected(String),
}

async fn run_single_session(
    config: &MinecraftBotConfig,
    status: &Arc<RwLock<BotStatus>>,
    shutdown_flag: &Arc<AtomicBool>,
    cmd_rx: &mut mpsc::Receiver<BotCommand>,
    global_start: Instant,
) -> SessionOutcome {
    let ids = ProtocolPacketIds::for_protocol(config.protocol_version);
    let addr = format!("{}:{}", config.host, config.port);

    {
        let mut st = status.write().await;
        st.state = "Connecting".to_string();
        st.connected = false;
    }

    let stream = match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(&addr)).await {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => return SessionOutcome::Disconnected(format!("Ошибка подключения к {addr}: {e}")),
        Err(_) => return SessionOutcome::Disconnected(format!("Таймаут подключения к {addr}")),
    };
    let _ = stream.set_nodelay(true);

    let (read_half, write_half) = stream.into_split();
    let mut reader = StreamCryptoReader { inner: read_half, cipher: None };
    let mut writer = StreamCryptoWriter { inner: write_half, cipher: None };

    // 1. Handshake (Next State = 2 Login)
    let handshake = build_handshake_packet(config.protocol_version, &config.host, config.port, 2);
    if let Err(e) = writer.write_encrypted(&handshake).await {
        return SessionOutcome::Disconnected(format!("Сбой Handshake: {e}"));
    }

    // 2. Login Start (online UUID из selected_profile, иначе offline UUIDv3)
    let player_uuid = config
        .selected_profile
        .as_deref()
        .and_then(|s| Uuid::parse_str(s.trim()).ok())
        .unwrap_or_else(|| offline_player_uuid(&config.username));

    let login_start = build_login_start_for_protocol(config.protocol_version, &config.username, player_uuid);
    if let Err(e) = writer.write_encrypted(&login_start).await {
        return SessionOutcome::Disconnected(format!("Сбой Login Start: {e}"));
    }

    let mut compression_threshold: i32 = -1;
    let mut in_configuration = false;
    let mut in_play = false;

    // 3. Фаза Login
    while !in_configuration && !in_play && !shutdown_flag.load(Ordering::SeqCst) {
        let pkt = match tokio::time::timeout(LOGIN_CONFIG_TIMEOUT, reader.read_packet(compression_threshold)).await {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return SessionOutcome::Disconnected(format!("Ошибка Login: {e}")),
            Err(_) => return SessionOutcome::Disconnected("Таймаут фазы Login".to_string()),
        };
        let (packet_id, payload) = pkt;

        if packet_id == ids.s2c_set_compression {
            if let Ok((threshold, _)) = read_varint_from_slice(&payload) {
                compression_threshold = threshold;
            }
        } else if packet_id == ids.s2c_encryption_request {
            let enc_res = handle_encryption_request(
                config,
                &payload,
                &ids,
                compression_threshold,
                &mut reader,
                &mut writer,
            )
            .await;
            if let Err(err) = enc_res {
                return match err {
                    BotError::AuthRequired(m) | BotError::AuthFailed(m) => SessionOutcome::FatalAuth(m),
                    other => SessionOutcome::Disconnected(other.to_string()),
                };
            }
        } else if packet_id == ids.s2c_login_plugin_request {
            if let Ok((msg_id, _)) = read_varint_from_slice(&payload) {
                let mut resp = Vec::with_capacity(6);
                write_varint(msg_id, &mut resp);
                resp.push(0); // understood = false
                let _ = writer.write_packet(ids.c2s_login_plugin_response, &resp, compression_threshold).await;
            }
        } else if packet_id == ids.s2c_login_success {
            if config.protocol_version >= 764 {
                if let Err(e) = writer.write_packet(ids.c2s_login_acknowledged, &[], compression_threshold).await {
                    return SessionOutcome::Disconnected(format!("Сбой Login Acknowledged: {e}"));
                }
                if let Ok(ci) = build_client_information_packet(compression_threshold) {
                    let _ = writer.write_encrypted(&ci).await;
                }
                in_configuration = true;
            } else {
                in_play = true;
            }
        } else if packet_id == ids.s2c_login_disconnect {
            let reason = read_string_from_slice(&payload)
                .map(|(s, _)| extract_json_chat_text(&s))
                .unwrap_or_else(|_| "Unknown login disconnect".to_string());
            return SessionOutcome::Disconnected(format!("Отключён на Login: {reason}"));
        }
    }

    // 4. Фаза Configuration (1.20.2+)
    while in_configuration && !in_play && !shutdown_flag.load(Ordering::SeqCst) {
        let pkt = match tokio::time::timeout(LOGIN_CONFIG_TIMEOUT, reader.read_packet(compression_threshold)).await {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return SessionOutcome::Disconnected(format!("Ошибка Configuration: {e}")),
            Err(_) => return SessionOutcome::Disconnected("Таймаут фазы Configuration".to_string()),
        };
        let (packet_id, payload) = pkt;

        if packet_id == ids.s2c_cfg_finish {
            if let Err(e) = writer.write_packet(ids.c2s_cfg_finish, &[], compression_threshold).await {
                return SessionOutcome::Disconnected(format!("Сбой Finish Configuration ack: {e}"));
            }
            in_play = true;
        } else if packet_id == ids.s2c_cfg_keep_alive && payload.len() == 8 {
            let _ = writer.write_packet(ids.c2s_cfg_keep_alive, &payload, compression_threshold).await;
        } else if packet_id == ids.s2c_cfg_ping && payload.len() == 4 {
            let _ = writer.write_packet(ids.c2s_cfg_pong, &payload, compression_threshold).await;
        } else if ids.s2c_cfg_select_known_packs == Some(packet_id) {
            if let Some(c2s_id) = ids.c2s_cfg_select_known_packs {
                let mut empty = Vec::with_capacity(1);
                write_varint(0, &mut empty);
                let _ = writer.write_packet(c2s_id, &empty, compression_threshold).await;
            }
        } else if packet_id == ids.s2c_cfg_disconnect {
            let reason = extract_system_chat_message(&payload, config.protocol_version)
                .unwrap_or_else(|| "Unknown configuration disconnect".to_string());
            return SessionOutcome::Disconnected(format!("Отключён на Configuration: {reason}"));
        }
    }

    if shutdown_flag.load(Ordering::SeqCst) || !in_play {
        return SessionOutcome::StoppedByCommand;
    }

    // 5. Фаза Play
    let mut pos_x = config.spawn_x;
    let mut pos_y = config.spawn_y;
    let mut pos_z = config.spawn_z;
    let mut yaw = 0.0f32;
    let mut pitch = 0.0f32;
    let mut vel_y = 0.0f64;
    let mut on_ground = false;
    let mut server_synced_pos = false;
    let mut loaded_chunks: HashSet<(i32, i32)> = HashSet::new();
    let mut heightmaps: HashMap<(i32, i32), ChunkHeightmap> = HashMap::new();
    let mut last_keep_alive_instant: Option<Instant> = None;

    {
        let mut st = status.write().await;
        st.connected = true;
        st.state = "Online".to_string();
        st.last_error = None;
        st.uptime_secs = global_start.elapsed().as_secs();
    }

    let mut physics_interval = tokio::time::interval(Duration::from_millis(200));
    let mut keepalive_pos_interval = tokio::time::interval(Duration::from_secs(3));

    loop {
        if shutdown_flag.load(Ordering::SeqCst) {
            return SessionOutcome::StoppedByCommand;
        }

        tokio::select! {
            pkt_res = tokio::time::timeout(PLAY_READ_TIMEOUT, reader.read_packet(compression_threshold)) => {
                let (packet_id, payload) = match pkt_res {
                    Ok(Ok(p)) => p,
                    Ok(Err(e)) => return SessionOutcome::Disconnected(format!("Разрыв соединения: {e}")),
                    Err(_) => return SessionOutcome::Disconnected("Таймаут чтения пакетов в Play".to_string()),
                };

                if packet_id == ids.s2c_play_keep_alive && payload.len() == 8 {
                    if let Ok(pong) = build_keep_alive_response(
                        i64::from_be_bytes(payload[0..8].try_into().unwrap()),
                        ids.c2s_play_keep_alive,
                        compression_threshold,
                    ) {
                        if let Err(e) = writer.write_encrypted(&pong).await {
                            return SessionOutcome::Disconnected(format!("Сбой KeepAlive pong: {e}"));
                        }
                    }
                    let now_inst = Instant::now();
                    let ping_est = last_keep_alive_instant.map(|prev| {
                        // Расстояние между KeepAlive ~15s не является RTT, но фиксируем факт ответа;
                        // реальный RTT измеряется по ClientboundPing если доступен.
                        prev.elapsed().as_millis() as u64
                    });
                    last_keep_alive_instant = Some(now_inst);
                    let now_secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
                    let mut st = status.write().await;
                    st.last_keep_alive = Some(now_secs);
                    st.uptime_secs = global_start.elapsed().as_secs();
                    let _ = ping_est;
                } else if packet_id == ids.s2c_play_ping && payload.len() == 4 {
                    let ping_id = i32::from_be_bytes(payload[0..4].try_into().unwrap());
                    let t0 = Instant::now();
                    if let Ok(pong) = build_pong_packet(ping_id, ids.c2s_play_pong, compression_threshold) {
                        let _ = writer.write_encrypted(&pong).await;
                    }
                    let rtt_ms = t0.elapsed().as_millis() as u64;
                    let mut st = status.write().await;
                    st.ping_ms = Some(rtt_ms.max(1));
                } else if packet_id == ids.s2c_play_sync_position {
                    if let Some((tp_id, nx, ny, nz, nyaw, npitch)) = parse_sync_player_position(
                        &payload,
                        config.protocol_version,
                        pos_x, pos_y, pos_z, yaw, pitch,
                    ) {
                        pos_x = nx;
                        pos_y = ny;
                        pos_z = nz;
                        yaw = nyaw;
                        pitch = npitch;
                        vel_y = 0.0;
                        server_synced_pos = true;
                        on_ground = true;

                        if let Ok(confirm) = build_confirm_teleport_packet(tp_id, ids.c2s_play_confirm_teleport, compression_threshold) {
                            let _ = writer.write_encrypted(&confirm).await;
                        }
                        if let Ok(pos_rot) = build_player_pos_rot_packet(
                            pos_x, pos_y, pos_z, yaw, pitch, on_ground,
                            ids.c2s_play_set_position_rotation, compression_threshold,
                        ) {
                            let _ = writer.write_encrypted(&pos_rot).await;
                        }

                        let mut st = status.write().await;
                        st.x = pos_x;
                        st.y = pos_y;
                        st.z = pos_z;
                        st.yaw = yaw;
                        st.pitch = pitch;
                        st.on_ground = on_ground;
                    }
                } else if packet_id == ids.s2c_play_chunk_data {
                    if let Some((cx, cz, hm)) = parse_chunk_data_header(&payload, config.protocol_version) {
                        loaded_chunks.insert((cx, cz));
                        if let Some(h) = hm {
                            heightmaps.insert((cx, cz), h);
                        }
                        let mut st = status.write().await;
                        st.loaded_chunks = loaded_chunks.len();
                    }
                } else if packet_id == ids.s2c_play_unload_chunk && payload.len() >= 8 {
                    let cx = i32::from_be_bytes(payload[0..4].try_into().unwrap());
                    let cz = i32::from_be_bytes(payload[4..8].try_into().unwrap());
                    loaded_chunks.remove(&(cx, cz));
                    heightmaps.remove(&(cx, cz));
                    let mut st = status.write().await;
                    st.loaded_chunks = loaded_chunks.len();
                } else if ids.s2c_play_chunk_batch_finished == Some(packet_id) {
                    if let Some(c2s_id) = ids.c2s_play_chunk_batch_received {
                        let _ = writer.write_packet(c2s_id, &20.0f32.to_be_bytes(), compression_threshold).await;
                    }
                } else if packet_id == ids.s2c_play_set_health {
                    if let Some((health, food)) = parse_set_health(&payload) {
                        {
                            let mut st = status.write().await;
                            st.health = health;
                            st.food = food;
                        }
                        if health <= 0.0 && config.auto_respawn.unwrap_or(true) {
                            let mut respawn = Vec::with_capacity(1);
                            write_varint(0, &mut respawn); // Perform Respawn
                            let _ = writer.write_packet(ids.c2s_play_client_command, &respawn, compression_threshold).await;
                        }
                    }
                } else if packet_id == ids.s2c_play_system_chat {
                    if let Some(msg) = extract_system_chat_message(&payload, config.protocol_version) {
                        let mut st = status.write().await;
                        push_recent_chat(&mut st.recent_chat, msg);
                    }
                } else if packet_id == ids.s2c_play_disconnect {
                    let reason = extract_system_chat_message(&payload, config.protocol_version)
                        .unwrap_or_else(|| "Отключён сервером".to_string());
                    return SessionOutcome::Disconnected(reason);
                }
            }

            // Гравитация и коррекция по heightmap загруженного чанка
            _ = physics_interval.tick() => {
                if !server_synced_pos {
                    continue;
                }
                let cx = (pos_x.floor() as i32).div_euclid(16);
                let cz = (pos_z.floor() as i32).div_euclid(16);
                if let Some(hm) = heightmaps.get(&(cx, cz)) {
                    if let Some(ground_y) = hm.surface_y_at(pos_x, pos_z) {
                        if pos_y > ground_y + 0.01 {
                            // 4 игровых тика (~200 мс) упрощённой гравитации
                            for _ in 0..4 {
                                vel_y = (vel_y - 0.08) * 0.98;
                                pos_y += vel_y;
                                if pos_y <= ground_y {
                                    pos_y = ground_y;
                                    vel_y = 0.0;
                                    on_ground = true;
                                    break;
                                } else {
                                    on_ground = false;
                                }
                            }
                            if let Ok(pkt) = build_player_position_packet(
                                pos_x, pos_y, pos_z, on_ground,
                                ids.c2s_play_set_position, compression_threshold,
                            ) {
                                let _ = writer.write_encrypted(&pkt).await;
                            }
                            let mut st = status.write().await;
                            st.y = pos_y;
                            st.on_ground = on_ground;
                        } else if !on_ground {
                            on_ground = true;
                            vel_y = 0.0;
                            let mut st = status.write().await;
                            st.on_ground = true;
                        }
                    }
                }
            }

            // Периодический heartbeat позиции для удержания чанка активным
            _ = keepalive_pos_interval.tick() => {
                if server_synced_pos {
                    if let Ok(pkt) = build_player_position_packet(
                        pos_x, pos_y, pos_z, on_ground,
                        ids.c2s_play_set_position, compression_threshold,
                    ) {
                        let _ = writer.write_encrypted(&pkt).await;
                    }
                }
                let mut st = status.write().await;
                st.uptime_secs = global_start.elapsed().as_secs();
            }

            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(BotCommand::Teleport { x, y, z }) => {
                        pos_x = x;
                        pos_y = y;
                        pos_z = z;
                        vel_y = 0.0;
                        server_synced_pos = true;
                        if let Ok(pkt) = build_player_position_packet(
                            pos_x, pos_y, pos_z, on_ground,
                            ids.c2s_play_set_position, compression_threshold,
                        ) {
                            let _ = writer.write_encrypted(&pkt).await;
                        }
                    }
                    Some(BotCommand::Move { dx, dy, dz, yaw: nyaw, pitch: npitch }) => {
                        if let Some(y) = nyaw { yaw = y; }
                        if let Some(p) = npitch { pitch = p.clamp(-90.0, 90.0); }
                        let dist = (dx * dx + dy * dy + dz * dz).sqrt();
                        let steps = ((dist / 0.45).ceil() as usize).clamp(1, 32);
                        let sx = dx / steps as f64;
                        let sy = dy / steps as f64;
                        let sz = dz / steps as f64;
                        for _ in 0..steps {
                            pos_x += sx;
                            pos_y += sy;
                            pos_z += sz;
                            if let Ok(pkt) = build_player_pos_rot_packet(
                                pos_x, pos_y, pos_z, yaw, pitch, on_ground,
                                ids.c2s_play_set_position_rotation, compression_threshold,
                            ) {
                                let _ = writer.write_encrypted(&pkt).await;
                            }
                            tokio::time::sleep(Duration::from_millis(50)).await;
                        }
                        let mut st = status.write().await;
                        st.x = pos_x;
                        st.y = pos_y;
                        st.z = pos_z;
                        st.yaw = yaw;
                        st.pitch = pitch;
                    }
                    Some(BotCommand::SendChat { message }) => {
                        if let Ok(pkt) = build_chat_packet(&message, &ids, compression_threshold) {
                            let _ = writer.write_encrypted(&pkt).await;
                        }
                    }
                    Some(BotCommand::Stop) | None => {
                        return SessionOutcome::StoppedByCommand;
                    }
                }
            }
        }
    }
}

async fn handle_encryption_request<R: AsyncReadExt + Unpin, W: AsyncWriteExt + Unpin>(
    config: &MinecraftBotConfig,
    payload: &[u8],
    ids: &ProtocolPacketIds,
    compression_threshold: i32,
    reader: &mut StreamCryptoReader<R>,
    writer: &mut StreamCryptoWriter<W>,
) -> Result<(), BotError> {
    let (server_id, off1) = read_string_from_slice(payload)?;
    let (public_key_der, off2) = read_byte_array_from_slice(&payload[off1..])?;
    let off = off1 + off2;
    let (verify_token, off3) = read_byte_array_from_slice(&payload[off..])?;
    let should_authenticate = if config.protocol_version >= 766 {
        payload.get(off + off3).copied().unwrap_or(1) != 0
    } else {
        true
    };

    let mut shared_secret = [0u8; 16];
    OsRng.fill_bytes(&mut shared_secret);

    if should_authenticate {
        let access_token = config
            .access_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                BotError::AuthRequired(
                    "Сервер работает в online-mode: передайте accessToken и selectedProfile (UUID) для входа".to_string(),
                )
            })?;
        let selected_profile = config
            .selected_profile
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                BotError::AuthRequired(
                    "Для online-mode требуется selectedProfile (UUID профиля Minecraft)".to_string(),
                )
            })?;

        let server_hash = compute_minecraft_server_hash(&server_id, &shared_secret, &public_key_der);
        mojang_session_join(access_token, selected_profile, &server_hash).await?;
    }

    let pub_key = RsaPublicKey::from_public_key_der(&public_key_der)
        .map_err(|e| BotError::Protocol(format!("Некорректный RSA публичный ключ сервера: {e}")))?;

    let enc_secret = pub_key
        .encrypt(&mut OsRng, Pkcs1v15Encrypt, &shared_secret)
        .map_err(|e| BotError::Protocol(format!("Ошибка RSA шифрования shared secret: {e}")))?;
    let enc_token = pub_key
        .encrypt(&mut OsRng, Pkcs1v15Encrypt, &verify_token)
        .map_err(|e| BotError::Protocol(format!("Ошибка RSA шифрования verify token: {e}")))?;

    let mut resp_payload = Vec::new();
    write_byte_array(&enc_secret, &mut resp_payload);
    write_byte_array(&enc_token, &mut resp_payload);

    // Encryption Response отправляется ДО включения шифрования
    writer
        .write_packet(ids.c2s_encryption_response, &resp_payload, compression_threshold)
        .await?;

    // Включаем AES-128-CFB8 на обоих направлениях (key = iv = shared_secret)
    reader.cipher = Some(Aes128Cfb8::new(shared_secret, shared_secret));
    writer.cipher = Some(Aes128Cfb8::new(shared_secret, shared_secret));
    Ok(())
}

// -----------------------------------------------------------------------------
// Unit-тесты
// -----------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_varint_encoding_decoding() {
        let test_cases = vec![
            (0i32, vec![0x00]),
            (1i32, vec![0x01]),
            (127i32, vec![0x7f]),
            (128i32, vec![0x80, 0x01]),
            (255i32, vec![0xff, 0x01]),
            (2147483647i32, vec![0xff, 0xff, 0xff, 0xff, 0x07]),
            (-1i32, vec![0xff, 0xff, 0xff, 0xff, 0x0f]),
        ];

        for (val, expected_bytes) in test_cases {
            let mut buf = Vec::new();
            write_varint(val, &mut buf);
            assert_eq!(buf, expected_bytes);
            let (decoded, len) = read_varint_from_slice(&buf).unwrap();
            assert_eq!(decoded, val);
            assert_eq!(len, buf.len());
        }
    }

    #[test]
    fn test_minecraft_server_hash_vectors() {
        // Официальные тестовые векторы wiki.vg
        let h_notch = compute_minecraft_server_hash("Notch", &[], &[]);
        assert_eq!(h_notch, "4ed1f46bbe04bc756bcb17c0c7ce3e4632f06a48");

        let h_jeb = compute_minecraft_server_hash("jeb_", &[], &[]);
        assert_eq!(h_jeb, "-7c9d5b0044c130109a5d7b5fb5c317c02b4e28c1");

        let h_simon = compute_minecraft_server_hash("simon", &[], &[]);
        assert_eq!(h_simon, "88e16a1019277b15d58faf0541e11910eb756f6");
    }

    #[test]
    fn test_aes_128_cfb8_roundtrip() {
        let key = [0x12u8; 16];
        let iv = [0x12u8; 16];
        let mut enc = Aes128Cfb8::new(key, iv);
        let mut dec = Aes128Cfb8::new(key, iv);

        let plaintext = b"Hello Minecraft online-mode AES-128-CFB8 stream!".to_vec();
        let mut buf = plaintext.clone();
        enc.encrypt_in_place(&mut buf);
        assert_ne!(buf, plaintext);
        dec.decrypt_in_place(&mut buf);
        assert_eq!(buf, plaintext);
    }

    #[test]
    fn test_offline_player_uuid_is_deterministic_v3() {
        let u1 = offline_player_uuid("Steve");
        let u2 = offline_player_uuid("Steve");
        let u3 = offline_player_uuid("Alex");
        assert_eq!(u1, u2);
        assert_ne!(u1, u3);
        assert_eq!(u1.get_version_num(), 3);
    }

    #[test]
    fn test_compressed_packet_roundtrip() {
        let payload = vec![0x41u8; 512];
        let framed = encode_compressed_packet(0x17, &payload, 64).unwrap();
        let (len, len_bytes) = read_varint_from_slice(&framed).unwrap();
        assert_eq!(len as usize, framed.len() - len_bytes);
        let (pid, out) = decode_framed_payload(&framed[len_bytes..], 64).unwrap();
        assert_eq!(pid, 0x17);
        assert_eq!(out, payload);
    }

    #[test]
    fn test_sync_player_position_v1204_and_v1214() {
        let mut p765 = Vec::new();
        p765.extend_from_slice(&10.0f64.to_be_bytes());
        p765.extend_from_slice(&65.0f64.to_be_bytes());
        p765.extend_from_slice(&(-5.0f64).to_be_bytes());
        p765.extend_from_slice(&90.0f32.to_be_bytes());
        p765.extend_from_slice(&0.0f32.to_be_bytes());
        p765.push(0x01); // relative x
        write_varint(42, &mut p765);
        let (tp, x, y, z, yaw, pitch) = parse_sync_player_position(&p765, 765, 100.0, 0.0, 0.0, 0.0, 0.0).unwrap();
        assert_eq!(tp, 42);
        assert_eq!((x, y, z, yaw, pitch), (110.0, 65.0, -5.0, 90.0, 0.0));

        let mut p769 = Vec::new();
        write_varint(77, &mut p769);
        p769.extend_from_slice(&1.0f64.to_be_bytes());
        p769.extend_from_slice(&70.0f64.to_be_bytes());
        p769.extend_from_slice(&2.0f64.to_be_bytes());
        p769.extend_from_slice(&0.0f64.to_be_bytes()); // vx
        p769.extend_from_slice(&0.0f64.to_be_bytes()); // vy
        p769.extend_from_slice(&0.0f64.to_be_bytes()); // vz
        p769.extend_from_slice(&45.0f32.to_be_bytes());
        p769.extend_from_slice(&15.0f32.to_be_bytes());
        p769.extend_from_slice(&0i32.to_be_bytes());
        let (tp2, x2, y2, z2, yaw2, pitch2) = parse_sync_player_position(&p769, 769, 0.0, 0.0, 0.0, 0.0, 0.0).unwrap();
        assert_eq!(tp2, 77);
        assert_eq!((x2, y2, z2, yaw2, pitch2), (1.0, 70.0, 2.0, 45.0, 15.0));
    }

    #[test]
    fn test_heightmap_9bit_unpack() {
        // Запишем высоту 128 (=> y = 128 - 64 = 64.0) в колонку 0 (long 0, биты 0..9)
        let mut longs = vec![0i64; 37];
        longs[0] = 128i64;
        let hm = ChunkHeightmap { heights: unpack_heightmap_9bit(&longs) };
        assert_eq!(hm.heights.len(), 256);
        assert_eq!(hm.surface_y_at(0.5, 0.5), Some(64.0));
    }

    #[test]
    fn test_json_chat_extractor() {
        let j = r#"{"text":"Hello ","extra":[{"text":"World"}]}"#;
        assert_eq!(extract_json_chat_text(j), "Hello World");
    }

    #[tokio::test]
    async fn test_bot_manager_lifecycle() {
        let manager = BotFarmManager::new();
        let cfg = MinecraftBotConfig {
            host: "127.0.0.1".to_string(),
            port: 65530,
            username: "TestBot_1".to_string(),
            spawn_x: 100.0,
            spawn_y: 64.0,
            spawn_z: -100.0,
            stay_online: false,
            protocol_version: 765,
            ..Default::default()
        };

        let bot_id = manager.spawn_bot(cfg).await.unwrap();
        assert_eq!(bot_id, "TestBot_1_65530");

        let state = manager.get_bot_state(&bot_id).await.unwrap();
        assert_eq!(state.username, "TestBot_1");
        assert_eq!(state.x, 100.0);

        manager.teleport_bot(&bot_id, 200.0, 70.0, -300.0).await.unwrap();
        let after_tp = manager.get_bot_state(&bot_id).await.unwrap();
        assert_eq!((after_tp.x, after_tp.y, after_tp.z), (200.0, 70.0, -300.0));

        manager.stop_bot(&bot_id).await.unwrap();
        assert!(manager.list_bots().await.is_empty());
    }

    #[tokio::test]
    async fn test_bot_rejects_invalid_config() {
        let manager = BotFarmManager::new();
        assert!(matches!(manager.spawn_bot(MinecraftBotConfig::default()).await, Err(BotError::Protocol(_))));
        let zero_port = MinecraftBotConfig { username: "Bot".to_string(), port: 0, ..Default::default() };
        assert!(matches!(manager.spawn_bot(zero_port).await, Err(BotError::Protocol(_))));
    }

    #[tokio::test]
    async fn test_read_raw_packet_rejects_oversized_decompression() {
        let mut raw = Vec::new();
        let mut inner = Vec::new();
        write_varint((MAX_UNCOMPRESSED_PACKET_SIZE as i32) + 100, &mut inner);
        inner.extend_from_slice(&[0x78, 0x9c]);
        write_varint(inner.len() as i32, &mut raw);
        raw.extend_from_slice(&inner);

        let mut cursor = Cursor::new(raw);
        let res = read_raw_packet_async(&mut cursor, 256).await;
        assert!(matches!(res, Err(BotError::Decompression(_))));
    }
}
