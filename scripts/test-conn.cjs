const net = require("net");

async function test(host) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port: 25565, timeout: 2000 }, () => {
      console.log(`[PASS] Connected to ${host}:25565`);
      s.destroy();
      resolve(true);
    });
    s.on("error", (err) => {
      console.log(`[FAIL] ${host}:25565 -> ${err.code || err.message}`);
      resolve(false);
    });
    s.on("timeout", () => {
      console.log(`[TIMEOUT] ${host}:25565`);
      s.destroy();
      resolve(false);
    });
  });
}

(async () => {
  await test("127.0.0.1");
  await test("localhost");
  await test("192.168.0.81");
})();
