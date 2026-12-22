/**
 * Geo Guess: kuratierter Orte-Pool. `coord` = [lon, lat] (WGS84).
 * `tier` = Level (1–9), aus dem der Ort gezogen wird.
 * `atlas` = Feature-Name in world-atlas, falls der Ort zu einem Gebiet gehört,
 * dessen Kartenname vom angezeigten Land abweicht.
 */
export const GEO_PLACES = [
  // Level 1 — weltbekannte Wahrzeichen
  { id: 'eiffelturm', name: 'Eiffelturm', country: 'Frankreich', coord: [2.2945, 48.8584], tier: 1 },
  { id: 'freiheitsstatue', name: 'Freiheitsstatue', country: 'USA', coord: [-74.0445, 40.6892], tier: 1 },
  { id: 'kolosseum', name: 'Kolosseum', country: 'Italien', coord: [12.4922, 41.8902], tier: 1 },
  { id: 'pyramiden-gizeh', name: 'Pyramiden von Gizeh', country: 'Ägypten', coord: [31.1342, 29.9792], tier: 1 },
  { id: 'taj-mahal', name: 'Taj Mahal', country: 'Indien', coord: [78.0421, 27.1751], tier: 1 },
  { id: 'sydney-opera', name: 'Sydney Opera House', country: 'Australien', coord: [151.2153, -33.8568], tier: 1 },
  { id: 'big-ben', name: 'Big Ben', country: 'Vereinigtes Königreich', coord: [-0.1246, 51.5007], tier: 1 },
  { id: 'christusstatue', name: 'Christusstatue in Rio', country: 'Brasilien', coord: [-43.2105, -22.9519], tier: 1 },
  { id: 'brandenburger-tor', name: 'Brandenburger Tor', country: 'Deutschland', coord: [13.3777, 52.5163], tier: 1 },
  { id: 'golden-gate', name: 'Golden Gate Bridge', country: 'USA', coord: [-122.4783, 37.8199], tier: 1 },

  // Level 2
  { id: 'louvre', name: 'Louvre', country: 'Frankreich', coord: [2.3376, 48.8606], tier: 2 },
  { id: 'machu-picchu', name: 'Machu Picchu', country: 'Peru', coord: [-72.545, -13.1631], tier: 2 },
  { id: 'chinesische-mauer', name: 'Chinesische Mauer', country: 'China', coord: [116.02, 40.36], tier: 2 },
  { id: 'akropolis', name: 'Akropolis', country: 'Griechenland', coord: [23.7257, 37.9715], tier: 2 },
  { id: 'burj-khalifa', name: 'Burj Khalifa', country: 'Vereinigte Arabische Emirate', coord: [55.2744, 25.1972], tier: 2 },
  { id: 'sagrada-familia', name: 'Sagrada Família', country: 'Spanien', coord: [2.1744, 41.4036], tier: 2 },
  { id: 'mount-everest', name: 'Mount Everest', country: 'Nepal', coord: [86.925, 27.9881], tier: 2 },
  { id: 'niagarafaelle', name: 'Niagarafälle', country: 'Kanada', coord: [-79.0742, 43.0799], tier: 2 },
  { id: 'times-square', name: 'Times Square', country: 'USA', coord: [-73.9855, 40.758], tier: 2 },
  { id: 'kreml', name: 'Kreml', country: 'Russland', coord: [37.6176, 55.752], tier: 2 },

  // Level 3
  { id: 'tokio', name: 'Tokio', country: 'Japan', coord: [139.6917, 35.6895], tier: 3 },
  { id: 'schiefer-turm-pisa', name: 'Schiefer Turm von Pisa', country: 'Italien', coord: [10.3966, 43.723], tier: 3 },
  { id: 'stonehenge', name: 'Stonehenge', country: 'Vereinigtes Königreich', coord: [-1.8262, 51.1789], tier: 3 },
  { id: 'petra', name: 'Petra', country: 'Jordanien', coord: [35.4444, 30.3285], tier: 3 },
  { id: 'angkor-wat', name: 'Angkor Wat', country: 'Kambodscha', coord: [103.867, 13.4125], tier: 3 },
  { id: 'tafelberg', name: 'Tafelberg', country: 'Südafrika', coord: [18.4098, -33.9628], tier: 3 },
  { id: 'neuschwanstein', name: 'Schloss Neuschwanstein', country: 'Deutschland', coord: [10.7498, 47.5576], tier: 3 },
  { id: 'fuji', name: 'Fuji', country: 'Japan', coord: [138.7274, 35.3606], tier: 3 },
  { id: 'grand-canyon', name: 'Grand Canyon', country: 'USA', coord: [-112.1129, 36.1069], tier: 3 },
  { id: 'chichen-itza', name: 'Chichén Itzá', country: 'Mexiko', coord: [-88.5686, 20.6843], tier: 3 },

  // Level 4 — Städte, Regionen, Naturwunder
  { id: 'uluru', name: 'Uluru', country: 'Australien', coord: [131.0369, -25.3444], tier: 4 },
  { id: 'iguazu', name: 'Iguazú-Wasserfälle', country: 'Argentinien', coord: [-54.4367, -25.6953], tier: 4 },
  { id: 'kilimandscharo', name: 'Kilimandscharo', country: 'Tansania', coord: [37.3556, -3.0674], tier: 4 },
  { id: 'venedig', name: 'Venedig', country: 'Italien', coord: [12.3155, 45.4408], tier: 4 },
  { id: 'hagia-sophia', name: 'Hagia Sophia', country: 'Türkei', coord: [28.9802, 41.0086], tier: 4 },
  { id: 'victoriafaelle', name: 'Victoriafälle', country: 'Simbabwe', coord: [25.8572, -17.9243], tier: 4 },
  { id: 'dubrovnik', name: 'Dubrovnik', country: 'Kroatien', coord: [18.0944, 42.6507], tier: 4 },
  { id: 'santorini', name: 'Santorini', country: 'Griechenland', coord: [25.4615, 36.3932], tier: 4 },
  { id: 'banff', name: 'Banff', country: 'Kanada', coord: [-115.5708, 51.1784], tier: 4 },
  { id: 'marrakesch', name: 'Marrakesch', country: 'Marokko', coord: [-7.9811, 31.6295], tier: 4 },

  // Level 5
  { id: 'reykjavik', name: 'Reykjavík', country: 'Island', coord: [-21.9426, 64.1466], tier: 5 },
  { id: 'kyoto', name: 'Kyoto', country: 'Japan', coord: [135.7681, 35.0116], tier: 5 },
  { id: 'galapagos', name: 'Galápagos-Inseln', country: 'Ecuador', coord: [-90.35, -0.62], tier: 5 },
  { id: 'halong-bucht', name: 'Halong-Bucht', country: 'Vietnam', coord: [107.2, 20.9], tier: 5 },
  { id: 'serengeti', name: 'Serengeti', country: 'Tansania', coord: [34.8333, -2.3333], tier: 5 },
  { id: 'bora-bora', name: 'Bora Bora', country: 'Französisch-Polynesien', coord: [-151.7415, -16.5004], tier: 5 },
  { id: 'salar-de-uyuni', name: 'Salar de Uyuni', country: 'Bolivien', coord: [-67.4891, -20.1338], tier: 5 },
  { id: 'kappadokien', name: 'Kappadokien', country: 'Türkei', coord: [34.8289, 38.6431], tier: 5 },
  { id: 'prag', name: 'Prag', country: 'Tschechien', coord: [14.4378, 50.0755], tier: 5 },
  { id: 'hongkong', name: 'Hongkong', country: 'China', atlas: 'Hong Kong', coord: [114.1694, 22.3193], tier: 5 },

  // Level 6
  { id: 'ushuaia', name: 'Ushuaia', country: 'Argentinien', coord: [-68.303, -54.8019], tier: 6 },
  { id: 'potala-palast', name: 'Potala-Palast', country: 'China', coord: [91.1172, 29.6578], tier: 6 },
  { id: 'bagan', name: 'Bagan', country: 'Myanmar', coord: [94.8585, 21.1717], tier: 6 },
  { id: 'yellowstone', name: 'Yellowstone-Nationalpark', country: 'USA', coord: [-110.5885, 44.428], tier: 6 },
  { id: 'matterhorn', name: 'Matterhorn', country: 'Schweiz', coord: [7.6586, 45.9763], tier: 6 },
  { id: 'milford-sound', name: 'Milford Sound', country: 'Neuseeland', coord: [167.8974, -44.6414], tier: 6 },
  { id: 'timbuktu', name: 'Timbuktu', country: 'Mali', coord: [-3.0026, 16.7666], tier: 6 },
  { id: 'sankt-petersburg', name: 'Sankt Petersburg', country: 'Russland', coord: [30.3351, 59.9343], tier: 6 },
  { id: 'sossusvlei', name: 'Sossusvlei', country: 'Namibia', coord: [15.2833, -24.7333], tier: 6 },
  { id: 'lissabon', name: 'Lissabon', country: 'Portugal', coord: [-9.1393, 38.7223], tier: 6 },

  // Level 7 — weniger offensichtliche Orte
  { id: 'sokotra', name: 'Sokotra', country: 'Jemen', coord: [53.8237, 12.4634], tier: 7 },
  { id: 'luang-prabang', name: 'Luang Prabang', country: 'Laos', coord: [102.1347, 19.8856], tier: 7 },
  { id: 'samarkand', name: 'Samarkand', country: 'Usbekistan', coord: [66.9597, 39.6542], tier: 7 },
  { id: 'lalibela', name: 'Lalibela', country: 'Äthiopien', coord: [39.0473, 12.0317], tier: 7 },
  { id: 'valparaiso', name: 'Valparaíso', country: 'Chile', coord: [-71.6127, -33.0472], tier: 7 },
  { id: 'tromso', name: 'Tromsø', country: 'Norwegen', coord: [18.9553, 69.6492], tier: 7 },
  { id: 'hobart', name: 'Hobart', country: 'Australien', coord: [147.3272, -42.8821], tier: 7 },
  { id: 'cartagena', name: 'Cartagena', country: 'Kolumbien', coord: [-75.4794, 10.391], tier: 7 },
  { id: 'mostar', name: 'Mostar', country: 'Bosnien und Herzegowina', coord: [17.8078, 43.3438], tier: 7 },
  { id: 'hoi-an', name: 'Hội An', country: 'Vietnam', coord: [108.338, 15.8801], tier: 7 },

  // Level 8
  { id: 'osterinsel', name: 'Osterinsel', country: 'Chile', coord: [-109.3497, -27.1127], tier: 8 },
  { id: 'nuuk', name: 'Nuuk', country: 'Grönland', coord: [-51.7216, 64.1814], tier: 8 },
  { id: 'ulan-bator', name: 'Ulan-Bator', country: 'Mongolei', coord: [106.9177, 47.9184], tier: 8 },
  { id: 'longyearbyen', name: 'Longyearbyen', country: 'Norwegen', coord: [15.6356, 78.2232], tier: 8 },
  { id: 'stone-town', name: 'Stone Town', country: 'Tansania', coord: [39.1925, -6.1659], tier: 8 },
  { id: 'thimphu', name: 'Thimphu', country: 'Bhutan', coord: [89.639, 27.4728], tier: 8 },
  { id: 'chefchaouen', name: 'Chefchaouen', country: 'Marokko', coord: [-5.2636, 35.1688], tier: 8 },
  { id: 'roraima', name: 'Roraima-Tepui', country: 'Venezuela', coord: [-60.7625, 5.1433], tier: 8 },
  { id: 'dallol', name: 'Dallol', country: 'Äthiopien', coord: [40.2997, 14.2417], tier: 8 },
  { id: 'hallstatt', name: 'Hallstatt', country: 'Österreich', coord: [13.6493, 47.5622], tier: 8 },

  // Level 9 — abgelegene Orte, Inseln, Naturdenkmäler
  { id: 'kerguelen', name: 'Kerguelen', country: 'Frankreich', atlas: 'Fr. S. Antarctic Lands', coord: [70.2167, -49.35], tier: 9 },
  { id: 'kap-hoorn', name: 'Kap Hoorn', country: 'Chile', coord: [-67.2667, -55.9833], tier: 9 },
  { id: 'jakutsk', name: 'Jakutsk', country: 'Russland', coord: [129.7333, 62.0278], tier: 9 },
  { id: 'muynak', name: 'Muynak', country: 'Usbekistan', coord: [59.0333, 43.7667], tier: 9 },
  { id: 'petropawlowsk', name: 'Petropawlowsk-Kamtschatski', country: 'Russland', coord: [158.6503, 53.0452], tier: 9 },
  { id: 'ilulissat', name: 'Ilulissat', country: 'Grönland', coord: [-51.0986, 69.2198], tier: 9 },
  { id: 'chinguetti', name: 'Chinguetti', country: 'Mauretanien', coord: [-12.3667, 20.45], tier: 9 },
  { id: 'nauru', name: 'Nauru', country: 'Nauru', coord: [166.9209, -0.5477], tier: 9 },
  { id: 'darvaza', name: 'Darvaza-Krater', country: 'Turkmenistan', coord: [58.4397, 40.2525], tier: 9 },
  { id: 'tsingy', name: 'Tsingy de Bemaraha', country: 'Madagaskar', coord: [44.75, -18.6667], tier: 9 },
];

export function placesForTier(tier) {
  return GEO_PLACES.filter((p) => p.tier === tier);
}
