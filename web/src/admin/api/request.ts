/** JSON 与二进制接口共用会话、401 处理和错误语义。 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

async function responseData(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      ...init,
    });
  } catch (error) {
    throw new ApiError(0, `网络请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 401 && unauthorizedHandler) {
    try {
      unauthorizedHandler();
    } catch {
      /* 认证跳转不能遮蔽原请求错误。 */
    }
  }
  if (!response.ok) {
    const data = await responseData(response);
    const message =
      (data as { error?: string } | null)?.error ??
      (typeof data === 'string' && data ? data : `请求失败（HTTP ${response.status}）`);
    throw new ApiError(response.status, message);
  }
  return response;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  return response.status === 204 ? (undefined as T) : ((await responseData(response)) as T);
}
