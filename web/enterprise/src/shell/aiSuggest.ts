import type { Service } from '../services';

/** AI 助手欢迎页「可以这样问」：按服务登记，只给当前成员能用的服务出示例，最多 4 条 */
const BY_SERVICE: Record<string, string> = {
  kb: '公司的报销流程是怎么规定的？',
  office: '帮我把上周例会的录音整理成纪要',
  members: '研发部现在有几位成员？',
};

export function suggestionsFor(services: Service[]): string[] {
  return services.flatMap((s) => (BY_SERVICE[s.dir] ? [BY_SERVICE[s.dir]] : [])).slice(0, 4);
}
