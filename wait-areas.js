// Mock pickup areas. Each centre stays on the same streets as the timeline moves.
const waitCenters = {
  ...Object.fromEntries(Object.entries(forecastAreas).map(([name, area]) => [name, area.center])),
  'Арбат': [37.595, 55.752], 'Тверской': [37.607, 55.766],
  'Китай-город': [37.634, 55.755], 'Мещанский': [37.633, 55.780],
  'Хамовники': [37.571, 55.718], 'Якиманка': [37.611, 55.730],
  'Лефортово': [37.704, 55.759], 'Даниловский': [37.625, 55.704],
  'Беговой': [37.559, 55.786], 'Аэропорт': [37.533, 55.802],
  'Сокол': [37.509, 55.809], 'Коптево': [37.521, 55.833],
  'Тимирязевский': [37.566, 55.820], 'Останкино': [37.610, 55.821],
  'Ростокино': [37.658, 55.840], 'Алексеевский': [37.648, 55.806],
  'Преображенское': [37.713, 55.796], 'Богородское': [37.703, 55.815],
  'Северное Тушино': [37.435, 55.861], 'Южное Тушино': [37.431, 55.843],
  'Покровское-Стрешнево': [37.457, 55.822], 'Митино': [37.361, 55.846],
  'Куркино': [37.394, 55.893], 'Ховрино': [37.487, 55.873],
  'Левобережный': [37.472, 55.863], 'Головинский': [37.509, 55.850],
  'Западное Дегунино': [37.538, 55.866], 'Восточное Дегунино': [37.566, 55.872],
  'Бескудниково': [37.564, 55.858], 'Дмитровский': [37.536, 55.891],
  'Лианозово': [37.574, 55.898], 'Бибирево': [37.606, 55.886],
  'Отрадное': [37.605, 55.863], 'Марфино': [37.589, 55.844],
  'Свиблово': [37.647, 55.858], 'Медведково': [37.663, 55.882],
  'Бабушкинский': [37.671, 55.863], 'Лосиноостровский': [37.695, 55.881],
  'Ярославский': [37.707, 55.861], 'Метрогородок': [37.755, 55.824],
  'Гольяново': [37.798, 55.821], 'Северное Измайлово': [37.799, 55.805],
  'Измайлово': [37.785, 55.788], 'Соколиная Гора': [37.733, 55.774],
  'Перово': [37.779, 55.750], 'Новогиреево': [37.817, 55.751],
  'Ивановское': [37.833, 55.772], 'Новокосино': [37.864, 55.742],
  'Вешняки': [37.816, 55.725], 'Косино-Ухтомский': [37.860, 55.712],
  'Некрасовка': [37.927, 55.703], 'Выхино': [37.817, 55.700],
  'Нижегородский': [37.731, 55.729], 'Текстильщики': [37.732, 55.710],
  'Рязанский': [37.780, 55.719], 'Южнопортовый': [37.683, 55.710],
  'Люблино': [37.764, 55.675], 'Марьино': [37.742, 55.651],
  'Капотня': [37.800, 55.635], 'Нагатинский Затон': [37.690, 55.684],
  'Нагатино-Садовники': [37.642, 55.678], 'Нагорный': [37.610, 55.666],
  'Донской': [37.600, 55.700], 'Котловка': [37.601, 55.681],
  'Москворечье-Сабурово': [37.671, 55.644], 'Братеево': [37.756, 55.634],
  'Зябликово': [37.741, 55.613], 'Орехово-Борисово': [37.714, 55.610],
  'Царицыно': [37.659, 55.621], 'Бирюлёво Восточное': [37.668, 55.587],
  'Бирюлёво Западное': [37.641, 55.582], 'Чертаново Северное': [37.600, 55.631],
  'Чертаново Центральное': [37.599, 55.613], 'Чертаново Южное': [37.593, 55.589],
  'Ясенево': [37.530, 55.606], 'Коньково': [37.524, 55.634],
  'Тёплый Стан': [37.491, 55.620], 'Обручевский': [37.514, 55.653],
  'Зюзино': [37.577, 55.650], 'Гагаринский': [37.555, 55.699],
  'Ломоносовский': [37.526, 55.680], 'Тропарёво-Никулино': [37.474, 55.657],
  'Очаково-Матвеевское': [37.457, 55.692], 'Дорогомилово': [37.545, 55.738],
  'Фили-Давыдково': [37.455, 55.725], 'Можайский': [37.408, 55.717],
  'Кунцево': [37.419, 55.736], 'Солнцево': [37.400, 55.647],
  'Ново-Переделкино': [37.359, 55.639], 'Внуково': [37.296, 55.611],
  'Северное Бутово': [37.574, 55.568], 'Южное Бутово': [37.528, 55.540],
  'Щербинка': [37.565, 55.500], 'Коммунарка': [37.486, 55.575],
  'Московский': [37.354, 55.600], 'Филатов Луг': [37.407, 55.602],
  'Десна': [37.376, 55.521], 'Троицк': [37.302, 55.484],
  'Кокошкино': [37.169, 55.597], 'Крёкшино': [37.125, 55.577],
  'Первомайское': [37.157, 55.531], 'Щапово': [37.404, 55.411],
  'Красная Пахра': [37.271, 55.431], 'Клёново': [37.342, 55.332],
  'Вороново': [37.158, 55.322], 'Рогово': [37.074, 55.232],
  'Киевский': [36.865, 55.432], 'Новофёдоровское': [36.964, 55.480],
  'Северный': [37.547, 55.930], 'Крюково': [37.176, 55.977],
  'Старое Крюково': [37.193, 55.982], 'Савёлки': [37.238, 55.990],
};

// Local tangent plane at Moscow's latitude, in kilometres.
function waitDistanceSq([x, y], [lon, lat]) {
  return ((x - lon) * 62.6) ** 2 + ((y - lat) * 111.2) ** 2;
}

function waitAreaSeed(name) {
  const [lon, lat] = waitCenters[name];
  return Math.round(lon * 1000) * 31 + Math.round(lat * 1000) * 17;
}

function waitMinutes(name, period) {
  return period.wait + waitAreaSeed(name) % 6;
}

// Surge prices and geobonuses have different scales. Within each one a
// stronger quote means a shorter wait. Time pins already carry minutes.
function orderMinutes(kind, amount) {
  if (kind === 'time') return amount;
  const peak = kind === 'bonus' ? 28 : 21;
  return Math.max(1, 1 + peak - amount);
}

// Mock estimates for the selected half-hour. Pickup is the drive to the
// passenger after accepting an order, separate from waiting for the offer.
function waitAreaEstimate({name, slot, minutes}) {
  const seed = waitAreaSeed(name);
  const rushHour = (slot >= 15 && slot < 21) || (slot >= 34 && slot < 40);
  const pickupMinutes = 2 + Math.floor(seed / 6) % 4 + Number(rushHour && seed % 2 === 0);
  // Keep the neighbourhood variation smaller than one minute of lost earnings.
  const localAdjustment = 5 * (Math.floor(seed / 24) % 2);
  const hourlyRubles = Math.max(680, 880 - 5 * Math.round((minutes - 1) * 2.8) - localAdjustment);
  return {hourlyRubles, pickupMinutes};
}

// Cut a local service footprint at the bisectors to neighbouring wait badges.
// The outer limit keeps the outermost districts from extending indefinitely.
function waitOutline(name, neighbours) {
  const center = waitCenters[name];
  let polygon = Array.from({length: 8}, (_, i) => {
    const angle = i * Math.PI / 4;
    return [center[0] + Math.cos(angle) * 6 / 62.6, center[1] + Math.sin(angle) * 6 / 111.2];
  });
  for (const other of neighbours) {
    const target = waitCenters[other];
    if (other === name || waitDistanceSq(center, target) > 144) continue;
    const clipped = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const da = waitDistanceSq(a, center) - waitDistanceSq(a, target);
      const db = waitDistanceSq(b, center) - waitDistanceSq(b, target);
      if (da <= 0) clipped.push(a);
      if ((da <= 0) !== (db <= 0)) {
        const t = da / (da - db);
        clipped.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    polygon = clipped;
  }
  return polygon;
}
