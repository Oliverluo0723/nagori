export interface Size {
  w: number;
  h: number;
}

/** 畫布長邊最多畫這麼多像素；全螢幕掉幀時調低這個，不減格數。 */
export const MAX_CANVAS_LONG = 1920;

/**
 * 外框裡能放的最大畫布。aspect 給 null 就是不管比例、整個填滿。
 * css：畫面上的大小（CSS px）。pixels：畫布要畫的像素數，長邊不超過 maxLong，每邊至少 1。
 */
export function fitCanvas(
  container: Size,
  aspect: Size | null,
  maxLong = MAX_CANVAS_LONG,
): { css: Size; pixels: Size } {
  let css: Size;
  if (!aspect) {
    css = { w: container.w, h: container.h };
  } else if (container.w * aspect.h <= container.h * aspect.w) {
    // 用整數比較決定哪一邊先頂到，頂到的那邊不經過除法，不會被浮點誤差少算 1 px
    css = { w: container.w, h: Math.floor((container.w * aspect.h) / aspect.w) };
  } else {
    css = { w: Math.floor((container.h * aspect.w) / aspect.h), h: container.h };
  }
  const k = Math.min(1, maxLong / Math.max(css.w, css.h, 1));
  return {
    css,
    pixels: { w: Math.max(1, Math.round(css.w * k)), h: Math.max(1, Math.round(css.h * k)) },
  };
}
