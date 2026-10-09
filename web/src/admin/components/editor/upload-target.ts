/** One upload batch owns its starting selection, independent of later UI focus. */
export interface ImageUploadTarget {
  insert: (url: string, alt: string) => boolean;
  cancel: () => void;
}
