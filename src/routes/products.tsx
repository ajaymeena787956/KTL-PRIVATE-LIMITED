import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { ProductGrid } from "@/components/site/ProductCard";
import { SearchBar } from "@/components/site/SearchBar";
import { SiteLayout } from "@/components/site/SiteLayout";
import { productsQuery, siteQuery } from "@/lib/store.queries";

export const Route = createFileRoute("/products")({
  validateSearch: z.object({
    q: z.string().max(80).optional(),
    category: z.string().max(80).optional(),
  }),
  loaderDeps: ({ search }) => ({ q: search.q, category: search.category }),
  loader: async ({ context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(siteQuery()),
      context.queryClient.ensureQueryData(productsQuery({ q: deps.q, category: deps.category })),
    ]);
  },
  head: () => ({
    meta: [
      { title: "All Products — KTL PRIVATE LIMITED" },
      {
        name: "description",
        content:
          "Browse electronics, appliances, furniture and office equipment from KTL PRIVATE LIMITED.",
      },
      { property: "og:title", content: "All Products — KTL PRIVATE LIMITED" },
      { property: "og:description", content: "Browse and book products online." },
    ],
  }),
  component: ProductsPage,
});

function ProductsPage() {
  const { q, category } = Route.useSearch();
  const { data: site } = useSuspenseQuery(siteQuery());
  const { data } = useSuspenseQuery(productsQuery({ q, category }));
  const [sort, setSort] = useState("newest");
  const [selectedBrand, setSelectedBrand] = useState("all");
  const [availability, setAvailability] = useState("all");
  const brands = [
    ...new Set(
      data.products
        .map((product) => product.brand)
        .filter((brand): brand is string => Boolean(brand?.trim())),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const brandFilteredProducts =
    selectedBrand === "all"
      ? data.products
      : data.products.filter((product) => product.brand === selectedBrand);
  const filteredProducts =
    availability === "all"
      ? brandFilteredProducts
      : brandFilteredProducts.filter((product) =>
          availability === "in-stock" ? product.stock_quantity > 0 : product.stock_quantity <= 0,
        );
  const sortedProducts = [...filteredProducts].sort((a, b) => {
    if (sort === "price-low") return a.price - b.price;
    if (sort === "price-high") return b.price - a.price;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  return (
    <SiteLayout>
      <div className="container-page py-10">
        <h1 className="mb-6 text-3xl font-bold">{q ? `Results for “${q}”` : "All products"}</h1>
        <SearchBar initial={q ?? ""} className="mb-6 max-w-xl" />
        <div className="mb-6 flex flex-wrap gap-2">
          <button
            type="button"
            className={`rounded-lg border px-4 py-2 text-sm ${!category ? "bg-primary text-primary-foreground" : ""}`}
            onClick={() =>
              (window.location.href = q ? `/products?q=${encodeURIComponent(q)}` : "/products")
            }
          >
            All Categories
          </button>
          {site.categories.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rounded-lg border px-4 py-2 text-sm ${category === item.slug ? "bg-primary text-primary-foreground" : ""}`}
              onClick={() =>
                (window.location.href = `/products?${new URLSearchParams({ ...(q ? { q } : {}), category: item.slug })}`)
              }
            >
              {item.name}
            </button>
          ))}
        </div>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <select
            aria-label="Filter by availability"
            value={availability}
            onChange={(e) => setAvailability(e.target.value)}
            className="rounded-lg border bg-card px-3 py-2 text-sm"
          >
            <option value="all">All Availability</option>
            <option value="in-stock">In Stock</option>
            <option value="out-of-stock">Out of Stock</option>
          </select>
          <select
            aria-label="Filter by brand"
            value={selectedBrand}
            onChange={(e) => setSelectedBrand(e.target.value)}
            className="rounded-lg border bg-card px-3 py-2 text-sm"
          >
            <option value="all">All Brands</option>
            {brands.map((brand) => (
              <option key={brand} value={brand}>
                {brand}
              </option>
            ))}
          </select>
          <p className="text-sm text-muted-foreground">{sortedProducts.length} products found</p>
          <select
            aria-label="Sort products"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-lg border bg-card px-3 py-2 text-sm"
          >
            <option value="newest">Newest First</option>
            <option value="price-low">Price: Low to High</option>
            <option value="price-high">Price: High to Low</option>
          </select>
        </div>
        {sortedProducts.length ? (
          <ProductGrid
            products={sortedProducts}
            defaultBooking={Number(site.settings?.default_booking_amount ?? 0)}
          />
        ) : (
          <p className="text-muted-foreground">No products found.</p>
        )}
      </div>
    </SiteLayout>
  );
}
