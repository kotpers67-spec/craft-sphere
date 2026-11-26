const net = require("net");

// Encode VarInt
function writeVarInt(value) {
  const bytes = [];
  while (true) {
    if ((value & ~0x7f) === 0) {
      bytes.push(value);
      return Buffer.from(bytes);
    }
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
}

function createPacket(packetId, data) {
  const idBuf = writeVarInt(packetId);
  const lengthBuf = writeVarInt(idBuf.length + data.length);
  return Buffer.concat([lengthBuf, idBuf, data]);
}

function createHandshakePacket(host, port, nextState, protocolVersion = 765) {
  const hostBuf = Buffer.from(host, "utf8");
  const hostLen = writeVarInt(hostBuf.length);
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port);
  const nextStateBuf = writeVarInt(nextState); // 1 = status, 2 = login
  const protoBuf = writeVarInt(protocolVersion);
  
  const payload = Buffer.concat([protoBuf, hostLen, hostBuf, portBuf, nextStateBuf]);
  return createPacket(0x00, payload);
}

function createLoginStartPacket(username) {
  const userBuf = Buffer.from(username, "utf8");
  const userLen = writeVarInt(userBuf.length);
  // For 1.20.4, Login Start has username + UUID boolean or UUID
  return createPacket(0x00, Buffer.concat([userLen, userBuf]));
}

async function simulateClient(host, port) {
  return new Promise((resolve) => {
    const client = net.createConnection({ host, port }, () => {
      console.log(`[CLIENT] Connected to ${host}:${port}`);
      // Send Handshake (nextState = 1: status)
      const handshake = createHandshakePacket(host, port, 1, 765);
      const statusRequest = createPacket(0x00, Buffer.alloc(0));
      client.write(Buffer.concat([handshake, statusRequest]));
    });

    client.on("data", (data) => {
      console.log(`[CLIENT] Received data from ${host}:${port} (${data.length} bytes)`);
      const str = data.toString("utf8");
      console.log(`[CLIENT] Payload snippet: ${str.slice(0, 150)}`);
      client.destroy();
      resolve(true);
    });

    client.on("error", (err) => {
      console.log(`[CLIENT] Error connecting to ${host}:${port}: ${err.message}`);
      resolve(false);
    });
  });
}

(async () => {
  console.log("--- Testing Handshake ---");
  await simulateClient("127.0.0.1", 25565);
  await simulateClient("localhost", 25565);
  await simulateClient("192.168.0.81", 25565);
})();
