export type AccountItem = { name: string; description: string; amount: string; kind: 'cash' | 'bank' | 'wallet' };
export type AssetItem = { name: string; description: string; amount: string; kind: 'motorbike' | 'laptop' };

export const accountItems: AccountItem[] = [
  { name: 'Thẻ tiền mặt', description: 'Tiền mặt sẵn có', amount: '2.500.000 đ', kind: 'cash' },
  { name: 'Vietcombank', description: 'Ngân hàng', amount: '53.000.000 đ', kind: 'bank' },
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
  { name: 'Ví MoMo', description: 'Ví điện tử', amount: '8.600.000 đ', kind: 'wallet' },
];

export const assetItems: AssetItem[] = [

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
