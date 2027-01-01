interface NexoraLogoProps {
  size?: number;
  className?: string;
}

export function NexoraLogo({ size = 32, className = '' }: NexoraLogoProps) {
  return (
    <img
      src="./src/assets/images/xora_logo.png"
      alt="Nexora Launcher"
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      className={`object-contain shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
