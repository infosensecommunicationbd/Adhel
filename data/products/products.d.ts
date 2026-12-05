/** Shape of the authored catalog in `products.js`. */
export type AuthoredProduct = {
  id: number;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  image?: string;
  /** Optional shop copy. The detail page composes a summary when it is absent. */
  description?: string;
  price: number;
  oldPrice?: number;
  discount?: number;
  rating?: number;
  reviews?: number;
  stock: number;
  featured?: boolean;
  flashSale?: boolean;
  newArrival?: boolean;
  bestSeller?: boolean;
};

declare const products: AuthoredProduct[];
export default products;
