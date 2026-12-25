import { render } from "vike/abort";
import { env } from "cloudflare:workers";
import { getPublicProductDetail } from "@/server/catalog/public";
import { getEnabledPaymentProviders } from "@/server/payment/config";
import { withServerDataErrorHandling } from "@/server/error-handling";

export type Data = Awaited<ReturnType<typeof data>>;

export async function data(pageContext: { routeParams: { slug: string } }) {
  return withServerDataErrorHandling("page data: product", pageContext, async () => {
    const [product, enabledProviders] = await Promise.all([
      getPublicProductDetail(env.DB, pageContext.routeParams.slug),
      getEnabledPaymentProviders(env.DB),
    ]);
    if (!product) throw render(404);
    const allowedIds = product.paymentProviderIds;
    const paymentProviders = allowedIds === null ? enabledProviders : enabledProviders.filter((provider) => allowedIds.includes(provider.id));
    return { ...product, paymentProviders };
  });
}
