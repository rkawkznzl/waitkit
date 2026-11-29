// 행사장 설정: 좌표, 예보 격자, 관측소(ASOS)
// - 관측소는 기상청 지상(종관, ASOS) 시간자료 API가 제공하는 지점 중 행사장과 가장 가까운 곳.
// - 지점 좌표는 기상청 기상자료개방포털 '지점정보'에 공개된 값이고, 거리는 그 좌표로 계산했다.
// - 화면에는 항상 "○○ 관측소 기준(행사장에서 약 ○km)"을 붙인다.

// 후보 지점(번호·이름·좌표). /api/check 에서 실제 호출과 거리 계산으로 다시 확인할 수 있다.
export const ASOS_CANDIDATES = [
  { id: '108', name: '서울', lat: 37.57142, lon: 126.9658 },
  { id: '112', name: '인천', lat: 37.47772, lon: 126.6249 },
  { id: '99', name: '파주', lat: 37.88589, lon: 126.76648 },
  { id: '201', name: '강화', lat: 37.70739, lon: 126.44633 },
];

export const VENUES = {
  kintex: {
    name: 'KINTEX',
    lat: 37.6688,
    lon: 126.7454,
    grid: { nx: 56, ny: 129 }, // 기상청 단기예보 격자
    asos: { id: '108', name: '서울', distanceKm: 22 }, // 대표 관측소: 가장 가까운 ASOS 지점(후보 중 22.2km, /api/check 로 확인). 비교 계산은 이 값으로만
    neighbors: ['112', '99', '201'], // 주변 관측소(인천·파주·강화): 같은 시간대 값의 범위만 참고로 보여 준다
  },
};

// 지점 번호 → { id, name, distanceKm(행사장과의 거리, 반올림), label }
export function stationInfo(id, venueKey = 'kintex') {
  const venue = VENUES[venueKey];
  const s = ASOS_CANDIDATES.find((c) => c.id === String(id));
  if (!venue || !s) return null;
  const km = id === venue.asos.id ? venue.asos.distanceKm : Math.round(distanceKm(venue, s));
  const info = { id: s.id, name: s.name, distanceKm: km };
  return { ...info, label: stationLabel(info) };
}

// 두 좌표 사이 거리(km)
export function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const stationLabel = (asos) => `${asos.name} 관측소 기준(행사장에서 약 ${asos.distanceKm}km)`;
