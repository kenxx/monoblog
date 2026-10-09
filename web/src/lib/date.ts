/** 发布日期保持原时区的日历日期，与构建服务器时区无关。 */
export function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}
