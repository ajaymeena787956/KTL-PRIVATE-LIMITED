type BuyNowInput = {
  productId: string;
  quantity?: number;
  selectedVariant?: Record<string, unknown>;
};

export async function buyNow(input: BuyNowInput) {
  const productId = input.productId?.trim();
  const quantity = input.quantity ?? 1;

  if (!productId) {
    return { success: false, reason: "invalid-product" };
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    return { success: false, reason: "invalid-quantity" };
  }

  return {
    success: true,
    redirectTo: `/checkout?mode=single&productId=${encodeURIComponent(productId)}&quantity=${quantity}`,
  };
}
