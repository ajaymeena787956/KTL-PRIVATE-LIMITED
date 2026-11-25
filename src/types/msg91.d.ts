interface ImportMetaEnv {
  readonly VITE_MSG91_WIDGET_ID: string;
  readonly VITE_MSG91_WIDGET_TOKEN_AUTH: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Msg91Response {
  type?: string;
  message?: string;
  reqId?: string;
  "access-token"?: string;
  [key: string]: unknown;
}

interface Window {
  initSendOTP?: (config: Record<string, unknown>) => void;
  sendOtp?: (
    identifier: string,
    success?: (data: Msg91Response) => void,
    failure?: (error: unknown) => void,
  ) => void;
  retryOtp?: (
    channel: string | null,
    success?: (data: Msg91Response) => void,
    failure?: (error: unknown) => void,
    reqId?: string,
  ) => void;
  verifyOtp?: (
    otp: string | number,
    success?: (data: Msg91Response) => void,
    failure?: (error: unknown) => void,
    reqId?: string,
  ) => void;
  getWidgetData?: () => unknown;
  isCaptchaVerified?: () => boolean;
}
