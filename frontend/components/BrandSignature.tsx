import AssetImage from "@/components/ui/AssetImage";
import { APP_BRAND, BRAND_ASSETS } from "@/config/brand-assets";
import { cn } from "@/lib/utils";

type BrandSignatureProps = {
  height?: number;
  priority?: boolean;
  className?: string;
};

export default function BrandSignature({ height = 117, priority = false, className }: BrandSignatureProps) {
  return (
    <figure className={cn("brand-signature", className)}>
      <AssetImage
        asset={BRAND_ASSETS.planningLogo}
        height={height}
        priority={priority}
        decorative
      />
      <figcaption className="brand-signature-credit" aria-label={`Desenvolvido por ${APP_BRAND.developer}`}>
        <span className="brand-signature-label">Desenvolvido por</span>
        <span className="brand-signature-name" data-text={APP_BRAND.developer}>{APP_BRAND.developer}</span>
      </figcaption>
    </figure>
  );
}
