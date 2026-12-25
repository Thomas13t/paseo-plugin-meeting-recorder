import type { PluginTheme } from "@getpaseo/plugin";
import { createContext, useContext } from "react";
import { Pressable, Text, View } from "react-native";
import { STRINGS } from "../shared/i18n";

export const StringsContext = createContext(STRINGS.en);
export const useStrings = () => useContext(StringsContext);

export type Tone = "primary" | "secondary" | "danger";

export const fontSize = (theme: PluginTheme, size: "sm" | "base" | "lg" | "xl" | "3xl") =>
  theme.fontSize?.[size] ?? { sm: 12, base: 14, lg: 16, xl: 20, "3xl": 30 }[size];

export function Label({
  theme,
  children,
  muted,
  size = "base",
  bold,
  color,
}: {
  theme: PluginTheme;
  children: React.ReactNode;
  muted?: boolean;
  size?: "sm" | "base" | "lg" | "xl" | "3xl";
  bold?: boolean;
  color?: string;
}) {
  return (
    <Text
      style={{
        color: color ?? (muted ? theme.colors.foregroundMuted : theme.colors.foreground),
        fontSize: fontSize(theme, size),
        fontWeight: bold ? "600" : "400",
      }}
    >
      {children}
    </Text>
  );
}

export function Button({
  theme,
  label,
  onPress,
  tone = "secondary",
  disabled,
  selected,
}: {
  theme: PluginTheme;
  label: string;
  onPress(): void;
  tone?: Tone;
  disabled?: boolean;
  selected?: boolean;
}) {
  const filled = tone === "primary" || selected;
  const background = tone === "danger" ? theme.colors.statusDanger : filled ? theme.colors.accent : theme.colors.surface2;
  const color = tone === "danger" || filled ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 8,
        backgroundColor: background,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color, fontSize: fontSize(theme, "base"), fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function Row({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>{children}</View>;
}

export function Notice({ theme, text, tone }: { theme: PluginTheme; text: string; tone: "danger" | "warning" | "success" }) {
  const color = { danger: theme.colors.statusDanger, warning: theme.colors.statusWarning, success: theme.colors.statusSuccess }[tone];
  return (
    <View style={{ borderLeftWidth: 3, borderLeftColor: color, paddingLeft: 10, paddingVertical: 4 }}>
      <Label theme={theme}>{text}</Label>
    </View>
  );
}

export const clock = (seconds: number) => {
  const total = Math.floor(seconds);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, "0")).join(":");
};
