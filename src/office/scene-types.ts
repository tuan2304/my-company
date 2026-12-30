import type { Flow } from './flow';
import type { Village } from './homes';
import type { Season } from './season';
import type { OfficeSim } from './sim';
import type { Lamp, PersonView, Place } from './status';

/** Giao diện giữa màn hình và bộ vẽ văn phòng pixel art (pixel.ts). */

export interface SceneDebug {
  people: Record<string, {
    place: Place; dest: Place; walking: boolean; x: number; z: number; seated: boolean; bubble: string; pile: number; lamp: Lamp;
    idle: Place | null; anim: string; facing: number;
  }>;
  papers: number;
  onBreak: boolean;
  beacon: boolean;
  sign: string;
}

export interface OfficeScene {
  /** Cập nhật tình trạng từng người (đèn, động tác, chồng giấy, bóng nói); người không có trong bảng coi như rảnh. */
  setViews: (views: Record<string, PersonView>) => void;
  /** Hết hạn mức: cả công ty ra khu nghỉ tới thời điểm `until` (mili giây); null là hết giờ nghỉ. */
  setBreak: (until: number | null) => void;
  /** Số việc đang chờ chính bạn; lớn hơn 0 thì đèn trên bàn Chủ nhấp nháy. */
  setOwnerWaiting: (count: number) => void;
  /** Cho một tờ giấy bay từ `flow.from` tới `flow.to`. */
  sendFlow: (flow: Flow) => void;
  select: (name: string | null) => void;
  /** Cấp của từng người, để đổi trang phục. */
  setRanks: (ranks: Record<string, number>) => void;
  /** Thanh bên vừa thu hoặc mở: lướt khung nhìn về giữa phần còn trống (trừ khi người dùng đã tự kéo). */
  refit: () => void;
  /** Lướt khung nhìn tới tòa nhà hoặc khu nhà ở. */
  focus: (where: 'office' | 'homes') => void;
  /** Lại gần nhà của một người, mở mái cho thấy bên trong. */
  visit: (name: string) => void;
  /** Đổi ngày (false) hoặc đêm (true) mà không dựng lại cảnh: khung nhìn, người đang chọn, đồ đang bay đều giữ nguyên. */
  setNight: (night: boolean) => void;
  /** Mở mái (true) hoặc đóng mái mọi nhà. */
  setRoofs: (off: boolean) => void;
  /** Vị trí (pixel, tính từ góc trên trái khung) của đầu mỗi người trên màn hình hiện tại; dùng để kiểm thử bằng trình duyệt. */
  screenPositions: () => Record<string, { x: number; y: number }>;
  /** Trạng thái bên trong, để kiểm thử bằng trình duyệt. */
  debug: () => SceneDebug;
  dispose: () => void;
}

export interface SceneOptions {
  dark: boolean;
  /** Phần mép (px) bị thanh menu, thanh bên và dock che: khung nhìn ban đầu chừa chỗ này ra. */
  insets?: () => { top: number; bottom: number; left: number };
  /** Người dùng bật "giảm chuyển động": nhân vật dịch chuyển tức thì, giấy hiện ở đích, không có dao động. */
  reducedMotion: boolean;
  onSelect: (name: string | null) => void;
  /** Khu nhà ở bên kia đường; không có thì chỉ vẽ tòa nhà. */
  village?: Village | null;
  /** Bộ mô phỏng của các tầng khác: người của họ đang ở ngoài đường thì vẫn thấy. */
  others?: OfficeSim[];
  /** Mở lên là nhìn khu nhà ở (dựng lại cảnh thì giữ chỗ đang xem). */
  startAt?: 'office' | 'homes';
  roofsOff?: boolean;
  /** Trang trí theo mùa; null là ngày thường. */
  season?: Season | null;
}
