// 票面和相机共用格式与时间边界。具体场次、身份和有效性仍由服务端判定。
export const openingLead = 30 * 60_000;

export function codeIssue(value: string) {
  if (/^https?:|^\/|^www\./i.test(value))
    return '这是活动链接，请出示个人活动票。';
  if (!value || value.length > 512 || /[\s\u0000-\u001f]/.test(value))
    return '无法识别，请出示本场个人活动票。';
}
