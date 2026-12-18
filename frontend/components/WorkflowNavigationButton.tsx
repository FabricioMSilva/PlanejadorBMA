import type { ButtonHTMLAttributes } from "react";
import { ArrowLeft, ArrowRight, Users } from "lucide-react";

type Palette = "michelin" | "violet" | "premium" | "emerald" | "executive";
type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  direction: "next" | "back";
  label: string;
  description?: string;
  variant?: "standard" | "premium";
  palette?: Palette;
};

const themePaletteStyle = "bg-[linear-gradient(135deg,rgb(var(--action-start))_0%,rgb(var(--action-mid))_48%,rgb(var(--action-end))_100%)] shadow-[0_10px_30px_rgb(var(--action-shadow)_/_0.22)] hover:shadow-[0_14px_36px_rgb(var(--action-shadow)_/_0.3)] focus-visible:ring-ring/40";
const paletteStyles: Record<Palette, string> = {
  michelin: themePaletteStyle,
  violet: themePaletteStyle,
  premium: themePaletteStyle,
  emerald: themePaletteStyle,
  executive: themePaletteStyle,
};

export default function WorkflowNavigationButton({
  direction, label, description, variant = "standard", palette = "premium", className = "", ...buttonProps
}: Props) {
  if (variant === "premium") {
    return <button {...buttonProps}
      className={`pcm-next-step-cta group relative isolate flex min-h-[76px] w-full max-w-[430px] items-center gap-2.5 overflow-hidden rounded-2xl border border-primary-foreground/10 border-t-primary-foreground/20 px-3 py-3 text-left text-primary-foreground transition-[transform,box-shadow,filter] duration-200 ease-out hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-45 disabled:transform-none disabled:hover:translate-y-0 disabled:hover:brightness-100 disabled:hover:shadow-none motion-reduce:transition-none sm:gap-4 sm:px-[18px] ${paletteStyles[palette]} ${className}`}>
      <span aria-hidden="true" className="relative z-10 grid size-[46px] shrink-0 place-items-center rounded-[14px] border border-primary-foreground/10 bg-primary-foreground/10 transition-[filter] duration-200 group-hover:brightness-125 max-[360px]:size-10">
        <Users size={22} />
      </span>
      <span className="relative z-10 min-w-0 flex-1">
        <span className="block whitespace-nowrap text-[13px] font-semibold leading-5 sm:text-base max-[360px]:text-[11px]">{label}</span>
        {description && <span className="mt-0.5 block truncate text-[11px] font-normal leading-4 text-primary-foreground/70 sm:text-xs">{description}</span>}
      </span>
      <span aria-hidden="true" className="relative z-10 flex h-9 shrink-0 items-center gap-2.5 border-l border-primary-foreground/15 pl-2.5 sm:gap-3 sm:pl-3">
        <ArrowRight size={22} className="transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none max-[360px]:size-5" />
      </span>
    </button>;
  }

  const NavigationIcon = direction === "back" ? ArrowLeft : ArrowRight;
  const appearance = direction === "back" ? "pcm-small-button" : "pcm-primary-button";
  return <button {...buttonProps} className={`${appearance} group ${className}`}>
    {direction === "back" && <NavigationIcon size={15} aria-hidden="true" />}
    {label}
    {direction === "next" && <NavigationIcon size={16} aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none" />}
  </button>;
}