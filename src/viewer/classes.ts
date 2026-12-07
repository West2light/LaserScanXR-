/**
 * Class labels of the public CRASLAB dataset (INESC TEC, CC BY 4.0), ids 0-33 as stored in the data.
 * Colours: structure (ceiling / floor / wall) muted, objects in distinct hues.
 */
export interface PointClass { id: number; ja: string; en: string; color: string }

const LIST: [string, string, string][] = [
  ['未分類', 'unassigned', '#6b7280'],
  ['天井', 'ceiling', '#cbd5e1'],
  ['床', 'floor', '#64748b'],
  ['壁', 'wall', '#e2e8f0'],
  ['ドア', 'door', '#b45309'],
  ['窓', 'window', '#38bdf8'],
  ['机', 'desk', '#f59e0b'],
  ['椅子', 'chair', '#ef4444'],
  ['キャビネット', 'cabinet', '#22c55e'],
  ['ワゴン', 'mobile cabinet', '#84cc16'],
  ['棚', 'shelf', '#a855f7'],
  ['換気口', 'vents', '#94a3b8'],
  ['水槽', 'water tank', '#0ea5e9'],
  ['ゴミ箱', 'bin', '#78716c'],
  ['箱', 'box', '#d97706'],
  ['ボード', 'board', '#14b8a6'],
  ['パソコン', 'computer', '#6366f1'],
  ['モニター', 'screen', '#3b82f6'],
  ['プリンター', 'printer', '#8b5cf6'],
  ['ベスト', 'vest', '#facc15'],
  ['スイッチ', 'switch', '#f472b6'],
  ['ペーパーディスペンサー', 'paper dispenser', '#fda4af'],
  ['消毒液ディスペンサー', 'alcohol dispenser', '#fb7185'],
  ['ケーブル', 'cable', '#111827'],
  ['電話', 'phone', '#e879f9'],
  ['ロボット', 'robot', '#f97316'],
  ['電気ケトル', 'water kettle', '#2dd4bf'],
  ['階段', 'stairs', '#a3a3a3'],
  ['はしご', 'ladder', '#eab308'],
  ['オイルヒーター', 'oil heater', '#dc2626'],
  ['パーティション', 'divider', '#10b981'],
  ['ハンガー', 'hanger', '#c026d3'],
  ['扇風機', 'fan', '#06b6d4'],
  ['ウォーターサーバー', 'water dispenser', '#60a5fa'],
];

export const CLASSES: PointClass[] = LIST.map(([ja, en, color], id) => ({ id, ja, en, color }));
export const CLASS_COUNT = CLASSES.length; // 34
