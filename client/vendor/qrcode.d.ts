// Types for the parts of the vendored qrcode-generator module the TV page uses.

export type ErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

export interface QRCode {
  addData(data: string, mode?: 'Numeric' | 'Alphanumeric' | 'Byte' | 'Kanji'): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
}

/** typeNumber 0 picks the smallest size that fits the data. */
export declare function qrcode(typeNumber: number, errorCorrectionLevel: ErrorCorrectionLevel): QRCode;
export default qrcode;
