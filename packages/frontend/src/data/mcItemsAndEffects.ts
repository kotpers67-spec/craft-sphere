// Локальные русские названия предметов и эффектов Minecraft 1.20.4 + генератор оффлайн пиксельных текстур

export interface EffectMeta {
  id: string;
  label: string;
  color: string;
  short: string;
  type: 'buff' | 'debuff';
}

export const EFFECTS_LIST: EffectMeta[] = [
  { id: 'speed', label: 'Скорость', color: '#38bdf8', short: 'СКР', type: 'buff' },
  { id: 'strength', label: 'Сила', color: '#ef4444', short: 'СИЛ', type: 'buff' },
  { id: 'regeneration', label: 'Регенерация', color: '#f472b6', short: 'РЕГ', type: 'buff' },
  { id: 'resistance', label: 'Сопротивление', color: '#818cf8', short: 'СОП', type: 'buff' },
  { id: 'fire_resistance', label: 'Огнестойкость', color: '#fb923c', short: 'ОГН', type: 'buff' },
  { id: 'night_vision', label: 'Ночное зрение', color: '#3b82f6', short: 'НЗР', type: 'buff' },
  { id: 'jump_boost', label: 'Прыгучесть', color: '#4ade80', short: 'ПРГ', type: 'buff' },
  { id: 'haste', label: 'Спешка', color: '#facc15', short: 'СПШ', type: 'buff' },
  { id: 'water_breathing', label: 'Подводное дыхание', color: '#22d3ee', short: 'ВДХ', type: 'buff' },
  { id: 'invisibility', label: 'Невидимость', color: '#cbd5e1', short: 'НЕВ', type: 'buff' },
  { id: 'absorption', label: 'Поглощение', color: '#eab308', short: 'ПОГ', type: 'buff' },
  { id: 'glowing', label: 'Свечение', color: '#fde047', short: 'СВТ', type: 'buff' },
  { id: 'poison', label: 'Отравление', color: '#22c55e', short: 'ОТР', type: 'debuff' },
  { id: 'slow_falling', label: 'Плавное падение', color: '#e2e8f0', short: 'ПЛП', type: 'buff' },
  { id: 'health_boost', label: 'Прилив здоровья', color: '#f43f5e', short: 'ЗДР', type: 'buff' },
  { id: 'saturation', label: 'Насыщение', color: '#f97316', short: 'НАС', type: 'buff' },
  { id: 'conduit_power', label: 'Сила источника', color: '#06b6d4', short: 'ИСТ', type: 'buff' },
  { id: 'dolphins_grace', label: 'Грация дельфина', color: '#67e8f9', short: 'ДЛФ', type: 'buff' },
  { id: 'hero_of_the_village', label: 'Герой деревни', color: '#10b981', short: 'ГЕР', type: 'buff' },
  { id: 'luck', label: 'Везение', color: '#34d399', short: 'ВЕЗ', type: 'buff' },
  { id: 'instant_health', label: 'Мгновенное лечение', color: '#f43f5e', short: 'ЛЕЧ', type: 'buff' },
  { id: 'instant_damage', label: 'Мгновенный урон', color: '#7f1d1d', short: 'УРН', type: 'debuff' },
  { id: 'slowness', label: 'Замедление', color: '#64748b', short: 'ЗАМ', type: 'debuff' },
  { id: 'weakness', label: 'Слабость', color: '#71717a', short: 'СЛБ', type: 'debuff' },
  { id: 'wither', label: 'Иссушение', color: '#5c2d16', short: 'ИСС', type: 'debuff' },
  { id: 'levitation', label: 'Левитация', color: '#d8b4fe', short: 'ЛЕВ', type: 'debuff' },
  { id: 'blindness', label: 'Слепота', color: '#475569', short: 'СЛП', type: 'debuff' },
  { id: 'darkness', label: 'Тьма', color: '#312e81', short: 'ТЬМ', type: 'debuff' },
  { id: 'mining_fatigue', label: 'Усталость', color: '#9ca3af', short: 'УСТ', type: 'debuff' },
  { id: 'hunger', label: 'Голод', color: '#65a30d', short: 'ГОЛ', type: 'debuff' },
  { id: 'nausea', label: 'Тошнота', color: '#84cc16', short: 'ТОШ', type: 'debuff' },
  { id: 'unluck', label: 'Невезение', color: '#57534e', short: 'НЕУ', type: 'debuff' },
  { id: 'bad_omen', label: 'Дурное знамение', color: '#1e293b', short: 'ЗНА', type: 'debuff' },
];

export const ITEM_NAMES_RU: Record<string, string> = {
  // Инструменты и оружие
  netherite_sword: 'Незеритовый меч',
  diamond_sword: 'Алмазный меч',
  iron_sword: 'Железный меч',
  golden_sword: 'Золотой меч',
  stone_sword: 'Каменный меч',
  wooden_sword: 'Деревянный меч',
  netherite_pickaxe: 'Незеритовая кирка',
  diamond_pickaxe: 'Алмазная кирка',
  iron_pickaxe: 'Железная кирка',
  golden_pickaxe: 'Золотая кирка',
  stone_pickaxe: 'Каменная кирка',
  wooden_pickaxe: 'Деревянная кирка',
  netherite_axe: 'Незеритовый топор',
  diamond_axe: 'Алмазный топор',
  iron_axe: 'Железный топор',
  golden_axe: 'Золотой топор',
  stone_axe: 'Каменный топор',
  wooden_axe: 'Деревянный топор',
  netherite_shovel: 'Незеритовая лопата',
  diamond_shovel: 'Алмазная лопата',
  iron_shovel: 'Железная лопата',
  golden_shovel: 'Золотая лопата',
  stone_shovel: 'Каменная лопата',
  wooden_shovel: 'Деревянная лопата',
  netherite_hoe: 'Незеритовая мотыга',
  diamond_hoe: 'Алмазная мотыга',
  iron_hoe: 'Железная мотыга',
  golden_hoe: 'Золотая мотыга',
  stone_hoe: 'Каменная мотыга',
  wooden_hoe: 'Деревянная мотыга',
  bow: 'Лук',
  crossbow: 'Арбалет',
  trident: 'Трезубец',
  shield: 'Щит',
  arrow: 'Стрела',
  spectral_arrow: 'Спектральная стрела',
  tipped_arrow: 'Стрела с эффектом',
  fishing_rod: 'Удочка',
  flint_and_steel: 'Огниво',
  shears: 'Ножницы',
  spyglass: 'Подзорная труба',
  brush: 'Кисть',
  // Броня
  netherite_helmet: 'Незеритовый шлем',
  netherite_chestplate: 'Незеритовый нагрудник',
  netherite_leggings: 'Незеритовые поножи',
  netherite_boots: 'Незеритовые ботинки',
  diamond_helmet: 'Алмазный шлем',
  diamond_chestplate: 'Алмазный нагрудник',
  diamond_leggings: 'Алмазные поножи',
  diamond_boots: 'Алмазные ботинки',
  iron_helmet: 'Железный шлем',
  iron_chestplate: 'Железный нагрудник',
  iron_leggings: 'Железные поножи',
  iron_boots: 'Железные ботинки',
  golden_helmet: 'Золотой шлем',
  golden_chestplate: 'Золотой нагрудник',
  golden_leggings: 'Золотые поножи',
  golden_boots: 'Золотые ботинки',
  chainmail_helmet: 'Кольчужный шлем',
  chainmail_chestplate: 'Кольчужный нагрудник',
  chainmail_leggings: 'Кольчужные поножи',
  chainmail_boots: 'Кольчужные ботинки',
  leather_helmet: 'Кожаный шлем',
  leather_chestplate: 'Кожаная куртка',
  leather_leggings: 'Кожаные штаны',
  leather_boots: 'Кожаные ботинки',
  turtle_helmet: 'Черепаший панцирь',
  elytra: 'Элитры',
  // Ценности и ресурсы
  diamond: 'Алмаз',
  emerald: 'Изумруд',
  netherite_ingot: 'Незеритовый слиток',
  netherite_scrap: 'Незеритовый лом',
  ancient_debris: 'Древние обломки',
  iron_ingot: 'Железный слиток',
  gold_ingot: 'Золотой слиток',
  copper_ingot: 'Медный слиток',
  raw_iron: 'Рудное железо',
  raw_gold: 'Рудное золото',
  raw_copper: 'Рудная медь',
  coal: 'Уголь',
  charcoal: 'Древесный уголь',
  redstone: 'Редстоун',
  lapis_lazuli: 'Лазурит',
  quartz: 'Кварц Незера',
  amethyst_shard: 'Осколок аметиста',
  nether_star: 'Звезда Незера',
  totem_of_undying: 'Тотем бессмертия',
  ender_pearl: 'Жемчуг Края',
  ender_eye: 'Око Эндера',
  blaze_rod: 'Огненный стержень',
  blaze_powder: 'Огненный порошок',
  ghast_tear: 'Слеза гаста',
  slime_ball: 'Сгусток слизи',
  gunpowder: 'Порох',
  string: 'Нить',
  feather: 'Перо',
  leather: 'Кожа',
  bone: 'Кость',
  bone_meal: 'Костная мука',
  stick: 'Палка',
  flint: 'Кремень',
  clay_ball: 'Глина',
  brick: 'Кирпич',
  nether_brick: 'Кирпич Незера',
  glowstone_dust: 'Светокаменная пыль',
  prismarine_shard: 'Осколок призмарина',
  prismarine_crystals: 'Кристаллы призмарина',
  shulker_shell: 'Панцирь шалкера',
  nautilus_shell: 'Раковина наутилуса',
  heart_of_the_sea: 'Сердце моря',
  echo_shard: 'Осколок эха',
  experience_bottle: 'Пузырёк опыта',
  book: 'Книга',
  enchanted_book: 'Зачарованная книга',
  writable_book: 'Книга с пером',
  written_book: 'Написанная книга',
  paper: 'Бумага',
  map: 'Пустая карта',
  filled_map: 'Карта',
  compass: 'Компас',
  recovery_compass: 'Компас восстановления',
  clock: 'Часы',
  name_tag: 'Бирка',
  lead: 'Поводок',
  saddle: 'Седло',
  bucket: 'Ведро',
  water_bucket: 'Ведро воды',
  lava_bucket: 'Ведро лавы',
  milk_bucket: 'Ведро молока',
  powder_snow_bucket: 'Ведро рыхлого снега',
  firework_rocket: 'Фейерверк',
  // Еда и зелья
  apple: 'Яблоко',
  golden_apple: 'Золотое яблоко',
  enchanted_golden_apple: 'Зачарованное золотое яблоко',
  bread: 'Хлеб',
  cooked_beef: 'Жареная говядина',
  beef: 'Сырая говядина',
  cooked_porkchop: 'Жареная свинина',
  porkchop: 'Сырая свинина',
  cooked_chicken: 'Жареная курятина',
  chicken: 'Сырая курятина',
  cooked_mutton: 'Жареная баранина',
  cooked_cod: 'Жареная треска',
  cooked_salmon: 'Жареный лосось',
  carrot: 'Морковь',
  golden_carrot: 'Золотая морковь',
  potato: 'Картофель',
  baked_potato: 'Печёный картофель',
  beetroot: 'Свёкла',
  melon_slice: 'Ломтик арбуза',
  pumpkin_pie: 'Тыквенный пирог',
  cake: 'Торт',
  cookie: 'Печенье',
  sweet_berries: 'Сладкие ягоды',
  glow_berries: 'Светящиеся ягоды',
  honey_bottle: 'Бутылочка мёда',
  potion: 'Зелье',
  splash_potion: 'Взрывное зелье',
  lingering_potion: 'Туманное зелье',
  glass_bottle: 'Пузырёк',
  wheat: 'Пшеница',
  wheat_seeds: 'Семена пшеницы',
  sugar_cane: 'Сахарный тростник',
  sugar: 'Сахар',
  egg: 'Яйцо',
  // Блоки
  stone: 'Камень',
  cobblestone: 'Булыжник',
  deepslate: 'Глубинный сланец',
  cobbled_deepslate: 'Дроблёный сланец',
  granite: 'Гранит',
  diorite: 'Диорит',
  andesite: 'Андезит',
  dirt: 'Земля',
  grass_block: 'Дёрн',
  sand: 'Песок',
  red_sand: 'Красный песок',
  gravel: 'Гравий',
  obsidian: 'Обсидиан',
  crying_obsidian: 'Плачущий обсидиан',
  bedrock: 'Коренная порода',
  netherrack: 'Незерак',
  soul_sand: 'Песок душ',
  end_stone: 'Эндерняк',
  oak_log: 'Дубовое бревно',
  spruce_log: 'Еловое бревно',
  birch_log: 'Берёзовое бревно',
  jungle_log: 'Бревно тропического дерева',
  acacia_log: 'Бревно акации',
  dark_oak_log: 'Бревно тёмного дуба',
  cherry_log: 'Вишнёвое бревно',
  oak_planks: 'Дубовые доски',
  spruce_planks: 'Еловые доски',
  birch_planks: 'Берёзовые доски',
  dark_oak_planks: 'Доски тёмного дуба',
  glass: 'Стекло',
  torch: 'Факел',
  soul_torch: 'Факел душ',
  lantern: 'Фонарь',
  glowstone: 'Светокамень',
  sea_lantern: 'Морской фонарь',
  chest: 'Сундук',
  ender_chest: 'Эндер-сундук',
  barrel: 'Бочка',
  shulker_box: 'Шалкеровый ящик',
  crafting_table: 'Верстак',
  furnace: 'Печь',
  blast_furnace: 'Плавильная печь',
  smoker: 'Коптильня',
  anvil: 'Наковальня',
  enchanting_table: 'Стол зачарования',
  brewing_stand: 'Зельеварка',
  beacon: 'Маяк',
  tnt: 'Динамит (TNT)',
  sponge: 'Губка',
  hopper: 'Воронка',
  piston: 'Поршень',
  sticky_piston: 'Липкий поршень',
  observer: 'Наблюдатель',
  repeater: 'Повторитель',
  comparator: 'Компаратор',
  lever: 'Рычаг',
  redstone_torch: 'Редстоуновый факел',
  redstone_block: 'Блок редстоуна',
  diamond_block: 'Алмазный блок',
  emerald_block: 'Изумрудный блок',
  iron_block: 'Железный блок',
  gold_block: 'Золотой блок',
  netherite_block: 'Незеритовый блок',
  coal_block: 'Угольный блок',
  white_wool: 'Белая шерсть',
  white_bed: 'Белая кровать',
  red_bed: 'Красная кровать',
  rail: 'Рельсы',
  powered_rail: 'Энергорельсы',
  minecart: 'Вагонетка',
  oak_boat: 'Дубовая лодка',
};

const WORD_TRANSLATIONS: Record<string, string> = {
  netherite: 'Незеритовый',
  diamond: 'Алмазный',
  iron: 'Железный',
  golden: 'Золотой',
  gold: 'Золото',
  stone: 'Каменный',
  wooden: 'Деревянный',
  wood: 'Деревянный',
  leather: 'Кожаный',
  chainmail: 'Кольчужный',
  copper: 'Медный',
  emerald: 'Изумрудный',
  oak: 'Дубовый',
  spruce: 'Еловый',
  birch: 'Берёзовый',
  acacia: 'Акациевый',
  cherry: 'Вишнёвый',
  crimson: 'Багровый',
  warped: 'Искажённый',
  bamboo: 'Бамбуковый',
  mangrove: 'Мангровый',
  deepslate: 'Сланцевый',
  blackstone: 'Чернитный',
  white: 'Белый',
  black: 'Чёрный',
  red: 'Красный',
  blue: 'Синий',
  green: 'Зелёный',
  yellow: 'Жёлтый',
  purple: 'Фиолетовый',
  orange: 'Оранжевый',
  pink: 'Розовый',
  cyan: 'Бирюзовый',
  light: 'Светло',
  dark: 'Тёмно',
  sword: 'меч',
  pickaxe: 'кирка',
  axe: 'топор',
  shovel: 'лопата',
  hoe: 'мотыга',
  helmet: 'шлем',
  chestplate: 'нагрудник',
  leggings: 'поножи',
  boots: 'ботинки',
  ore: 'руда',
  block: 'блок',
  ingot: 'слиток',
  nugget: 'кусочек',
  planks: 'доски',
  log: 'бревно',
  stairs: 'ступеньки',
  slab: 'плита',
  fence: 'забор',
  gate: 'калитка',
  door: 'дверь',
  trapdoor: 'люк',
  button: 'кнопка',
  pressure: 'нажимная',
  plate: 'плита',
  wool: 'шерсть',
  carpet: 'ковёр',
  glass: 'стекло',
  pane: 'панель',
  terracotta: 'керамика',
  concrete: 'бетон',
  powder: 'порошок',
  bed: 'кровать',
  banner: 'флаг',
  candle: 'свеча',
  shulker: 'шалкеровый',
  box: 'ящик',
  pot: 'горшок',
  sign: 'табличка',
  boat: 'лодка',
  spawn: 'яйцо призыва',
  egg: 'яйцо',
  music: 'пластинка',
  disc: 'диск',
  seeds: 'семена',
  sapling: 'саженец',
  leaves: 'листва',
  cooked: 'жареная',
  raw: 'сырая',
  bucket: 'ведро',
  potion: 'зелье',
  arrow: 'стрела',
  trim: 'отделка',
  smithing: 'кузнечный',
  template: 'шаблон',
};

export function formatItemNameRu(id: string): string {
  const clean = id.replace(/^minecraft:/, '').toLowerCase();
  if (ITEM_NAMES_RU[clean]) return ITEM_NAMES_RU[clean];

  const parts = clean.split('_');
  const translated = parts.map((p) => WORD_TRANSLATIONS[p] || p);
  const joined = translated.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function getItemColor(id: string): string {
  const s = id.toLowerCase();
  if (s.includes('enchanted') || s.includes('totem') || s.includes('nether_star')) return '#facc15';
  if (s.includes('netherite')) return '#c084fc';
  if (s.includes('diamond')) return '#38bdf8';
  if (s.includes('emerald')) return '#34d399';
  if (s.includes('ender') || s.includes('amethyst') || s.includes('obsidian') || s.includes('shulker')) return '#c084fc';
  if (s.includes('gold')) return '#fde047';
  if (s.includes('copper')) return '#fb923c';
  if (s.includes('redstone') || s.includes('tnt') || s.includes('apple')) return '#f87171';
  if (s.includes('lapis') || s.includes('water')) return '#60a5fa';
  if (s.includes('iron') || s.includes('elytra')) return '#e2e8f0';
  if (s.includes('wood') || s.includes('oak') || s.includes('spruce') || s.includes('stick')) return '#d97706';
  return '#a8a29e';
}

export function getLocalAvatarDataUri(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const hairColors = ['#3b2618', '#1f1f24', '#854d0e', '#7c2d12', '#1e3a8a', '#581c87'];
  const eyeColors = ['#3f3f9e', '#15803d', '#0369a1', '#7e22ce', '#b45309'];
  const skinColors = ['#c6906b', '#d9a07b', '#a87453', '#e6b89c'];

  const hair = hairColors[Math.abs(hash) % hairColors.length];
  const eye = eyeColors[Math.abs(hash >> 3) % eyeColors.length];
  const skin = skinColors[Math.abs(hash >> 6) % skinColors.length];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">
    <rect width="8" height="8" fill="${skin}"/>
    <rect width="8" height="2" fill="${hair}"/>
    <rect x="0" y="2" width="1" height="1" fill="${hair}"/><rect x="7" y="2" width="1" height="1" fill="${hair}"/>
    <rect x="1" y="4" width="1" height="1" fill="#fff"/><rect x="2" y="4" width="1" height="1" fill="${eye}"/>
    <rect x="5" y="4" width="1" height="1" fill="${eye}"/><rect x="6" y="4" width="1" height="1" fill="#fff"/>
    <rect x="3" y="5" width="2" height="1" fill="#9c6b4e"/>
    <rect x="2" y="6" width="4" height="2" fill="#5e3a24"/>
    <rect x="3" y="6" width="2" height="1" fill="#a86454"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function getLocalBodyDataUri(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const shirtColors = ['#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ef4444', '#64748b'];
  const hairColors = ['#3b2618', '#1f1f24', '#854d0e', '#7c2d12', '#1e3a8a'];
  const shirt = shirtColors[Math.abs(hash) % shirtColors.length];
  const hair = hairColors[Math.abs(hash >> 2) % hairColors.length];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 32" shape-rendering="crispEdges">
    <rect x="4" y="0" width="8" height="8" fill="#c6906b"/>
    <rect x="4" y="0" width="8" height="2" fill="${hair}"/>
    <rect x="5" y="4" width="1" height="1" fill="#fff"/><rect x="6" y="4" width="1" height="1" fill="#3f3f9e"/>
    <rect x="9" y="4" width="1" height="1" fill="#3f3f9e"/><rect x="10" y="4" width="1" height="1" fill="#fff"/>
    <rect x="6" y="6" width="4" height="2" fill="#5e3a24"/>
    <rect x="4" y="8" width="8" height="12" fill="${shirt}"/>
    <rect x="0" y="8" width="4" height="4" fill="${shirt}"/>
    <rect x="12" y="8" width="4" height="4" fill="${shirt}"/>
    <rect x="0" y="12" width="4" height="8" fill="#c6906b"/>
    <rect x="12" y="12" width="4" height="8" fill="#c6906b"/>
    <rect x="4" y="20" width="4" height="10" fill="#3730a3"/>
    <rect x="8" y="20" width="4" height="10" fill="#312e81"/>
    <rect x="4" y="30" width="4" height="2" fill="#4b5563"/>
    <rect x="8" y="30" width="4" height="2" fill="#374151"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
