export type CatalogItem = {
  id: string;
  name: string;
  price: number;
  category: string;
  image: string;
  description: string;
  imageData?: string;
};

export const catalog: CatalogItem[] = [
];

export const catalogById = new Map(catalog.map((item) => [item.id, item]));
