export const HEALTH_GAME_NOTICE =
  '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';

export type CadpaRating = '8+' | '12+' | '16+';

export interface ComplianceNoticeOptions {
  gameTitle: string;
  genreDescription: string;
  rating?: CadpaRating;
  hasRewardedAds?: boolean;
  hasCloudSave?: boolean;
}

export interface ComplianceDocument {
  healthNotice: string;
  ageRatingTitle: string;
  ageRatingParagraphs: string[];
  privacyTitle: string;
  privacyParagraphs: string[];
}

/**
 * Generates commercially-friendly, store-compliant CN game compliance notices
 * without locking out future monetization or exposing engineering jargon.
 */
export function createComplianceNotices(options: ComplianceNoticeOptions): ComplianceDocument {
  const rating = options.rating ?? '12+';
  const minAge = rating === '8+' ? 8 : rating === '16+' ? 16 : 12;
  const adSentence = options.hasRewardedAds
    ? '本游戏支持免费体验，包含由玩家主动触发的可选激励视频互动；若后续开放增值内容，将严格遵循国家网络游戏管理规范及未成年人保护政策。'
    : '本游戏遵循国家网络游戏管理规范及未成年人保护政策。';
  const cloudClause = options.hasCloudSave
    ? '（或经您授权的平台/官方云存档）'
    : '';

  return {
    healthNotice: HEALTH_GAME_NOTICE,
    ageRatingTitle: `适龄提示（CADPA ${rating}）`,
    ageRatingParagraphs: [
      `1. 《${options.gameTitle}》为${options.genreDescription}，不含写实暴力、恐怖或不良诱导内容，适用于年满 ${minAge} 周岁及以上的用户，建议未成年人在家长监护下体验。`,
      `2. ${adSentence}`,
      '3. 本游戏配合平台实名认证与防沉迷体系运行，倡导合理安排娱乐时间，切勿沉迷游戏。',
    ],
    privacyTitle: `《${options.gameTitle}》隐私政策概要`,
    privacyParagraphs: [
      `1. 最小必要原则：本游戏仅在设备本地${cloudClause}保存游戏进度、解锁记录与音量操控设置，不采集通讯录、相册、麦克风、地理位置或剪贴板等敏感设备权限。`,
      '2. 第三方组件说明：当您主动点击激励视频或云存档功能时，游戏将调用所在平台或授权服务接口以完成奖励发放与进度同步，除必要校验信息外不向第三方共享个人数据。',
      '3. 数据控制权：您可随时在「游戏设置 → 存档与关于」中导出、导入或清空本地游戏记录。',
    ],
  };
}
