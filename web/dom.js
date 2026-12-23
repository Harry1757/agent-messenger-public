export const $ = (id) => document.getElementById(id);

/** 동적 텍스트는 전부 textContent 로만 들어간다. innerHTML 은 이 파일에 없다. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
