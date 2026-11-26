import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

export interface FixtureOptions {
  name?: string;
  version?: string;
  port?: number;
  motd?: string;
  eula?: boolean;
}

/**
 * Утилита генерации тестовых серверов Minecraft и валидных ZIP/JAR архивов без сторонних зависимостей.
 */
export class ServerFixtureBuilder {
  private static createdDirs: string[] = [];

  /**
   * Создание стандартного ZIP/JAR архива в буфере памяти.
   * Полностью соответствует спецификации PKZIP 2.0 (сигнатура PK\x03\x04).
   */
  public static createZipBuffer(files: Record<string, string | Buffer>): Buffer {
    const localHeaders: Buffer[] = [];
    const cdHeaders: Buffer[] = [];
    let offset = 0;

    const entries = Object.entries(files);

    for (const [name, content] of entries) {
      const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
      const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
      const crc = zlib.crc32(dataBuf);

      // Local File Header (30 байт + имя)
      const lh = Buffer.alloc(30 + nameBuf.length);
      lh.writeUInt32LE(0x04034b50, 0); // Сигнатура PK\x03\x04
      lh.writeUInt16LE(20, 4);         // Версия для извлечения (2.0)
      lh.writeUInt16LE(0, 6);          // Флаги
      lh.writeUInt16LE(0, 8);          // Метод сжатия: 0 (Store)
      lh.writeUInt16LE(0, 10);         // Время
      lh.writeUInt16LE(0, 12);         // Дата
      lh.writeUInt32LE(crc, 14);       // CRC-32
      lh.writeUInt32LE(dataBuf.length, 18); // Сжатый размер
      lh.writeUInt32LE(dataBuf.length, 22); // Исходный размер
      lh.writeUInt16LE(nameBuf.length, 26); // Длина имени
      lh.writeUInt16LE(0, 28);         // Длина экстра-поля
      nameBuf.copy(lh, 30);

      localHeaders.push(lh, dataBuf);

      // Central Directory Header (46 байт + имя)
      const cdh = Buffer.alloc(46 + nameBuf.length);
      cdh.writeUInt32LE(0x02014b50, 0); // Сигнатура PK\x01\x02
      cdh.writeUInt16LE(20, 4);          // Сделано версией
      cdh.writeUInt16LE(20, 6);          // Требуемая версия
      cdh.writeUInt16LE(0, 8);           // Флаги
      cdh.writeUInt16LE(0, 10);          // Метод сжатия: Store
      cdh.writeUInt16LE(0, 12);          // Время
      cdh.writeUInt16LE(0, 14);          // Дата
      cdh.writeUInt32LE(crc, 16);        // CRC-32
      cdh.writeUInt32LE(dataBuf.length, 20); // Сжатый размер
      cdh.writeUInt32LE(dataBuf.length, 24); // Исходный размер
      cdh.writeUInt16LE(nameBuf.length, 28); // Длина имени
      cdh.writeUInt16LE(0, 30);          // Экстра поле
      cdh.writeUInt16LE(0, 32);          // Комментарий
      cdh.writeUInt16LE(0, 34);          // Номер диска
      cdh.writeUInt16LE(0, 36);          // Внутренние атрибуты
      cdh.writeUInt32LE(0, 38);          // Внешние атрибуты
      cdh.writeUInt32LE(offset, 42);     // Смещение локального заголовка
      nameBuf.copy(cdh, 46);

      cdHeaders.push(cdh);
      offset += lh.length + dataBuf.length;
    }

    const cdOffset = offset;
    const cdBuf = Buffer.concat(cdHeaders);
    const cdSize = cdBuf.length;

    // End of Central Directory Record (22 байта)
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); // Сигнатура PK\x05\x06
    eocd.writeUInt16LE(0, 4);          // Номер этого диска
    eocd.writeUInt16LE(0, 6);          // Диск начала центрального каталога
    eocd.writeUInt16LE(entries.length, 8);  // Записей на диске
    eocd.writeUInt16LE(entries.length, 10); // Всего записей
    eocd.writeUInt32LE(cdSize, 12);    // Размер центрального каталога
    eocd.writeUInt32LE(cdOffset, 16);  // Смещение центрального каталога
    eocd.writeUInt16LE(0, 20);         // Длина комментария

    return Buffer.concat([...localHeaders, cdBuf, eocd]);
  }

  /**
   * Создание временной папки для сервера
   */
  public static createTempDir(prefix: string = 'cs-e2e-'): string {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    this.createdDirs.push(tempDir);
    return tempDir;
  }

  /**
   * Создание чистого сервера Vanilla
   */
  public static createVanillaFixture(opts: FixtureOptions = {}): string {
    const dir = this.createTempDir('cs-vanilla-');
    const version = opts.version || '1.20.4';
    const port = opts.port || 25565;
    const motd = opts.motd || 'Vanilla E2E Server';

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\nMain-Class: net.minecraft.server.Main\nImplementation-Version: ${version}\n`
    });

    fs.writeFileSync(path.join(dir, 'server.jar'), jarBuf);
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${port}\nmotd=${motd}\npvp=true\nlevel-name=world\nonline-mode=false\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), opts.eula === false ? 'eula=false\n' : 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера Paper
   */
  public static createPaperFixture(opts: FixtureOptions & { build?: string } = {}): string {
    const dir = this.createTempDir('cs-paper-');
    const version = opts.version || '1.20.4';
    const build = opts.build || '380';
    const jarName = `paper-${version}-${build}.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\nMain-Class: io.papermc.paperclip.Main\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.mkdirSync(path.join(dir, 'libraries/io/papermc'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'paper.yml'), '# Paper configuration file\nsettings:\n  load-permissions: true\n');
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'Paper E2E Server'}\nlevel-name=world\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера Purpur
   */
  public static createPurpurFixture(opts: FixtureOptions & { build?: string } = {}): string {
    const dir = this.createTempDir('cs-purpur-');
    const version = opts.version || '1.20.2';
    const build = opts.build || '2050';
    const jarName = `purpur-${version}-${build}.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\nMain-Class: org.purpurmc.purpur.Main\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.writeFileSync(path.join(dir, 'purpur.yml'), '# Purpur config\n');
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'Purpur E2E Server'}\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера Spigot
   */
  public static createSpigotFixture(opts: FixtureOptions = {}): string {
    const dir = this.createTempDir('cs-spigot-');
    const version = opts.version || '1.20.1';
    const jarName = `spigot-${version}.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\nMain-Class: org.bukkit.craftbukkit.Main\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.writeFileSync(path.join(dir, 'spigot.yml'), '# Spigot config\n');
    // craftsphere-server.json для 100% совместимости с ServerScanner
    fs.writeFileSync(
      path.join(dir, 'craftsphere-server.json'),
      JSON.stringify({ software: 'spigot', version, jarName }, null, 2)
    );
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'Spigot E2E Server'}\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера Fabric
   */
  public static createFabricFixture(opts: FixtureOptions & { mcVersion?: string; loaderVersion?: string } = {}): string {
    const dir = this.createTempDir('cs-fabric-');
    const mc = opts.mcVersion || '1.20.4';
    const loader = opts.loaderVersion || '0.15.7';
    const jarName = `fabric-server-mc.${mc}-loader.${loader}-launcher.1.0.0.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\nMain-Class: net.fabricmc.loader.impl.launch.server.FabricServerLauncher\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.writeFileSync(path.join(dir, 'fabric-server-launcher.properties'), `serverJar=server.jar\n`);
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'Fabric E2E Server'}\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера Forge
   */
  public static createForgeFixture(opts: FixtureOptions & { forgeVersion?: string } = {}): string {
    const dir = this.createTempDir('cs-forge-');
    const version = opts.version || '1.20.1';
    const forge = opts.forgeVersion || '47.2.0';
    const jarName = `forge-${version}-${forge}.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.mkdirSync(path.join(dir, 'libraries/net/minecraftforge'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'Forge E2E Server'}\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера NeoForge
   */
  public static createNeoForgeFixture(opts: FixtureOptions = {}): string {
    const dir = this.createTempDir('cs-neoforge-');
    const version = opts.version || '20.4.80-beta';
    const jarName = `neoforge-${version}.jar`;

    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': `Manifest-Version: 1.0\n`
    });

    fs.writeFileSync(path.join(dir, jarName), jarBuf);
    fs.mkdirSync(path.join(dir, 'libraries/net/neoforged'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      `server-port=${opts.port || 25565}\nmotd=${opts.motd || 'NeoForge E2E Server'}\n`
    );
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание сервера с набором модов
   */
  public static createFixtureWithMods(
    mods: Array<{
      filename: string;
      manifest: Record<string, any>;
      type?: 'fabric' | 'forge' | 'legacy';
    }>,
    baseOpts: FixtureOptions = {}
  ): string {
    const dir = this.createVanillaFixture(baseOpts);
    const modsDir = path.join(dir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });

    for (const mod of mods) {
      let files: Record<string, string> = {};
      if (mod.type === 'forge') {
        files['META-INF/mods.toml'] = Object.entries(mod.manifest)
          .map(([k, v]) => `${k}="${v}"`)
          .join('\n');
      } else if (mod.type === 'legacy') {
        files['mcmod.info'] = JSON.stringify([mod.manifest]);
      } else {
        files['fabric.mod.json'] = JSON.stringify(mod.manifest);
      }

      const modBuf = this.createZipBuffer(files);
      fs.writeFileSync(path.join(modsDir, mod.filename), modBuf);
    }

    return dir;
  }

  /**
   * Создание сервера с набором плагинов
   */
  public static createFixtureWithPlugins(
    plugins: Array<{
      filename: string;
      pluginYml: Record<string, any>;
      isPaper?: boolean;
    }>,
    baseOpts: FixtureOptions = {}
  ): string {
    const dir = this.createPaperFixture(baseOpts);
    const pluginsDir = path.join(dir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });

    for (const p of plugins) {
      const yamlContent = Object.entries(p.pluginYml)
        .map(([k, v]) => {
          if (Array.isArray(v)) {
            return `${k}:\n${v.map((item) => `  - ${item}`).join('\n')}`;
          }
          return `${k}: ${v}`;
        })
        .join('\n');

      const manifestKey = p.isPaper ? 'paper-plugin.yml' : 'plugin.yml';
      const pluginBuf = this.createZipBuffer({ [manifestKey]: yamlContent });
      fs.writeFileSync(path.join(pluginsDir, p.filename), pluginBuf);
    }

    return dir;
  }

  /**
   * Создание сервера с комплексными настройками и списками игроков
   */
  public static createSettingsFixture(options: {
    props?: Record<string, any>;
    ops?: any[];
    whitelist?: any[];
    bannedPlayers?: any[];
    bannedIps?: any[];
    worlds?: string[];
  }): string {
    const dir = this.createTempDir('cs-settings-');

    // Ядро
    const jarBuf = this.createZipBuffer({ 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n' });
    fs.writeFileSync(path.join(dir, 'server.jar'), jarBuf);

    // server.properties
    const defaultProps: Record<string, any> = {
      'server-port': 25565,
      motd: 'CraftSphere Settings Test',
      pvp: true,
      difficulty: 'hard',
      gamemode: 'survival',
      'online-mode': false,
      'max-players': 50,
      'view-distance': 12,
      'level-name': 'world'
    };
    const mergedProps = { ...defaultProps, ...options.props };
    const propLines = Object.entries(mergedProps).map(([k, v]) => `${k}=${v}`).join('\n');
    fs.writeFileSync(path.join(dir, 'server.properties'), propLines);

    // ops.json
    if (options.ops) {
      fs.writeFileSync(path.join(dir, 'ops.json'), JSON.stringify(options.ops, null, 2));
    }

    // whitelist.json
    if (options.whitelist) {
      fs.writeFileSync(path.join(dir, 'whitelist.json'), JSON.stringify(options.whitelist, null, 2));
    }

    // banned-players.json
    if (options.bannedPlayers) {
      fs.writeFileSync(path.join(dir, 'banned-players.json'), JSON.stringify(options.bannedPlayers, null, 2));
    }

    // banned-ips.json
    if (options.bannedIps) {
      fs.writeFileSync(path.join(dir, 'banned-ips.json'), JSON.stringify(options.bannedIps, null, 2));
    }

    // Миры
    const worlds = options.worlds || ['world'];
    for (const w of worlds) {
      const worldDir = path.join(dir, w);
      fs.mkdirSync(path.join(worldDir, 'region'), { recursive: true });
      fs.writeFileSync(path.join(worldDir, 'level.dat'), Buffer.from([0x1f, 0x8b, 0x08, 0x00])); // gzip magic bytes
      fs.writeFileSync(path.join(worldDir, 'region/r.0.0.mca'), Buffer.alloc(1024 * 10)); // 10 КБ имитация чанков
    }

    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Создание полного промышленного сервера PaperMC для Tier 4
   */
  public static createProductionPaperFixture(): string {
    const dir = this.createTempDir('cs-prod-paper-');

    // Ядро Paper
    const jarBuf = this.createZipBuffer({
      'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nMain-Class: io.papermc.paperclip.Main\n'
    });
    fs.writeFileSync(path.join(dir, 'paper-1.20.4-496.jar'), jarBuf);
    fs.mkdirSync(path.join(dir, 'libraries/io/papermc'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'paper.yml'), 'settings:\n  load-permissions: true\n');

    // 3 мира: world, world_nether, world_the_end
    for (const w of ['world', 'world_nether', 'world_the_end']) {
      const wDir = path.join(dir, w);
      fs.mkdirSync(path.join(wDir, 'region'), { recursive: true });
      fs.writeFileSync(path.join(wDir, 'level.dat'), Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
      fs.writeFileSync(path.join(wDir, 'region/r.0.0.mca'), Buffer.alloc(1024 * 50));
    }

    // 5 плагинов
    const pluginsDir = path.join(dir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    const prodPlugins = [
      { name: 'ViaVersion.jar', yml: 'name: ViaVersion\nversion: 4.9.2\nmain: com.viaversion.ViaVersionPlugin\n' },
      { name: 'LuckPerms.jar', yml: 'name: LuckPerms\nversion: 5.4.102\nmain: me.lucko.luckperms.bukkit.loader.BukkitLoaderPlugin\n' },
      { name: 'Vault.jar', yml: 'name: Vault\nversion: 1.7.3\nmain: net.milkbowl.vault.Vault\n' },
      { name: 'EssentialsX.jar', yml: 'name: Essentials\nversion: 2.20.1\nmain: com.earth2me.essentials.Essentials\n' },
      { name: 'WorldEdit.jar', yml: 'name: WorldEdit\nversion: 7.2.15\nmain: com.sk89q.worldedit.bukkit.WorldEditPlugin\n' }
    ];
    for (const p of prodPlugins) {
      const pBuf = this.createZipBuffer({ 'plugin.yml': p.yml });
      fs.writeFileSync(path.join(pluginsDir, p.name), pBuf);
    }

    // Настройки
    fs.writeFileSync(
      path.join(dir, 'server.properties'),
      [
        'server-port=25590',
        'motd=Production CraftSphere Network',
        'online-mode=false',
        'max-players=100',
        'level-name=world',
        'pvp=true',
        'difficulty=normal'
      ].join('\n')
    );

    // Игроки
    const ops = [
      { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'Notch', level: 4, bypassesPlayerLimit: true },
      { uuid: '4566e69f-c907-48ee-8d71-d7ba5aa00d20', name: 'Jeb', level: 4, bypassesPlayerLimit: false },
      { uuid: '616ab5a4-9dae-4784-b452-16f6e559526c', name: 'Dinnerbone', level: 3, bypassesPlayerLimit: false }
    ];
    fs.writeFileSync(path.join(dir, 'ops.json'), JSON.stringify(ops, null, 2));

    const whitelist = Array.from({ length: 10 }).map((_, i) => ({
      uuid: `uuid-whitelist-player-${i + 1}`,
      name: `Player_${i + 1}`
    }));
    fs.writeFileSync(path.join(dir, 'whitelist.json'), JSON.stringify(whitelist, null, 2));

    const bans = [
      { uuid: 'bad-uuid-1', name: 'Griefer1', created: '2026-01-01', source: 'Notch', expires: 'forever', reason: 'X-Ray' },
      { uuid: 'bad-uuid-2', name: 'Griefer2', created: '2026-01-02', source: 'Jeb', expires: 'forever', reason: 'Fly Hack' }
    ];
    fs.writeFileSync(path.join(dir, 'banned-players.json'), JSON.stringify(bans, null, 2));
    fs.writeFileSync(path.join(dir, 'usercache.json'), JSON.stringify([]));

    // EULA
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');

    return dir;
  }

  /**
   * Безопасная очистка временных папок с защитой от Windows EPERM / EBUSY
   */
  public static cleanup(dirPath?: string): void {
    const targets = dirPath ? [dirPath] : this.createdDirs;
    for (const d of targets) {
      if (fs.existsSync(d)) {
        try {
          fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch {
          // Игнорируем блокировки Windows
        }
      }
    }
    if (!dirPath) {
      this.createdDirs = [];
    }
  }
}
