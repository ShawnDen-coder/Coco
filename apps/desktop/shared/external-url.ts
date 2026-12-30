// Never resolve a relative action against the development server or coco://app.
export function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) && URL.canParse(url);
}
