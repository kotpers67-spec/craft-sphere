import net from 'node:net';

const AUTH_REQ_ID = 1;
const CMD_REQ_ID = 2;
const END_REQ_ID = 3;
const SERVERDATA_RESPONSE_VALUE = 0;
const SERVERDATA_EXECCOMMAND = 2;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_AUTH = 3;
const MIN_PACKET_BYTES = 14; // 4 (length) + 4 (id) + 4 (type) + 2 (null terminators)
const MAX_PACKET_LENGTH = 65536;

export class RconClient {
  private host: string;
  private port: number;
  private pass: string;

  constructor(host: string = '127.0.0.1', port: number = 25575, pass: string = '') {
    this.host = host;
    this.port = port;
    this.pass = pass;
  }

  public async executeCommand(command: string): Promise<string> {
    if (!this.pass) {
      throw new Error('RCON password is required');
    }
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      socket.setTimeout(3500);

      let authed = false;
      let settled = false;
      const chunks: Buffer[] = [];
      let bufferedBytes = 0;
      const responseParts: string[] = [];
      let idleFlushTimer: NodeJS.Timeout | null = null;

      const compactBuffer = (): Buffer => {
        if (chunks.length === 0) return Buffer.alloc(0);
        if (chunks.length === 1) return chunks[0];
        const merged = Buffer.concat(chunks, bufferedBytes);
        chunks.length = 0;
        chunks.push(merged);
        return merged;
      };

      const cleanup = () => {
        if (idleFlushTimer) {
          clearTimeout(idleFlushTimer);
          idleFlushTimer = null;
        }
        socket.removeAllListeners();
        socket.destroy();
      };

      const finishResolve = (value: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      function createPacket(id: number, type: number, body: string): Buffer {
        const bodyBuf = Buffer.from(body, 'utf8');
        const len = 4 + 4 + bodyBuf.length + 2;
        const buf = Buffer.alloc(4 + len);
        buf.writeInt32LE(len, 0);
        buf.writeInt32LE(id, 4);
        buf.writeInt32LE(type, 8);
        bodyBuf.copy(buf, 12);
        buf.writeInt8(0, 12 + bodyBuf.length);
        buf.writeInt8(0, 13 + bodyBuf.length);
        return buf;
      }

      socket.connect(this.port, this.host, () => {
        socket.write(createPacket(AUTH_REQ_ID, SERVERDATA_AUTH, this.pass));
      });

      socket.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        bufferedBytes += chunk.length;
        let buffer = compactBuffer();

        while (buffer.length >= 4) {
          const packetLen = buffer.readInt32LE(0);
          if (packetLen < 10 || packetLen > MAX_PACKET_LENGTH) {
            finishReject(new Error(`Invalid RCON packet length: ${packetLen}`));
            return;
          }

          const totalLen = 4 + packetLen;
          if (buffer.length < totalLen || totalLen < MIN_PACKET_BYTES) {
            break;
          }

          const respId = buffer.readInt32LE(4);
          const respType = buffer.readInt32LE(8);
          const body = buffer.subarray(12, totalLen - 2).toString('utf8');
          buffer = buffer.subarray(totalLen);
          chunks.length = 0;
          if (buffer.length > 0) {
            chunks.push(buffer);
          }
          bufferedBytes = buffer.length;

          if (!authed) {
            if (respId === -1) {
              finishReject(new Error('RCON Authentication failed'));
              return;
            }
            if (respType === SERVERDATA_AUTH_RESPONSE && respId === AUTH_REQ_ID) {
              authed = true;
              socket.write(createPacket(CMD_REQ_ID, SERVERDATA_EXECCOMMAND, command));
              // Пустой sentinel-пакет для корректного определения конца многопакетного ответа
              socket.write(createPacket(END_REQ_ID, SERVERDATA_RESPONSE_VALUE, ''));
            } else if (respId !== AUTH_REQ_ID) {
              finishReject(new Error(`Unexpected RCON auth response id: ${respId}`));
              return;
            }
          } else {
            if (respId === -1) {
              finishReject(new Error('RCON Authentication failed'));
              return;
            }
            if (respId === CMD_REQ_ID && respType === SERVERDATA_RESPONSE_VALUE) {
              responseParts.push(body);
              if (idleFlushTimer) clearTimeout(idleFlushTimer);
              idleFlushTimer = setTimeout(() => {
                finishResolve(responseParts.join(''));
              }, 120);
            } else if (respId === END_REQ_ID) {
              finishResolve(responseParts.join(''));
              return;
            }
          }
        }
      });

      socket.on('error', (err) => {
        finishReject(err);
      });

      socket.on('timeout', () => {
        finishReject(new Error('RCON Timeout'));
      });

      socket.on('close', () => {
        if (!settled) {
          finishReject(new Error('RCON Connection closed'));
        }
      });
    });
  }
}
