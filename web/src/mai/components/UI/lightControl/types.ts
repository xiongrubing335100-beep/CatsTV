export type LightDirection = 'top' | 'front' | 'left' | 'right' | 'back' | 'bottom' | 'custom';
export type LightViewMode = 'perspective' | 'front';
export type SceneLightRole = 'key' | 'fill' | 'rim' | 'back' | 'ambient' | 'point';

export interface LightPosition3D {
  x: number;
  y: number;
  z: number;
}

export interface SceneLight {
  id: string;
  role: SceneLightRole;
  rotationX: number;
  rotationY: number;
  color: string;
  intensity: number;
}

export interface LightingSettings {
  direction: LightDirection;
  hardness: 'soft' | 'hard';
  brightness: number;
  color: string;
  isActive: boolean;
  customPosition?: LightPosition3D;
  /** 色温 UI 的持久值；旧画布没有该字段时按 5600K 补齐。 */
  colorTemperature?: number;
  /** qiaodomayi 式轮廓光开关；缺省为开。 */
  rimLight?: boolean;
  /** 轮廓光在球面上的自定义位置；缺省时用默认侧背光位。 */
  rimLightPosition?: LightPosition3D;
  /** 智能布光预设名（三点布光 / 篝火光等）；手动改基础光位后清空。 */
  layoutPreset?: string;
  /** 多灯列表；缺省时由当前主光 + 轮廓光合成。 */
  sceneLights?: SceneLight[];
  selectedLightIndex?: number;
}
