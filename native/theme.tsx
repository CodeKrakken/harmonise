import { Pressable, StyleSheet, Text } from "react-native";
import type { ButtonProps } from "react-native";

export const colors = {
  background: "#000000",
  secondaryBackground: "#151515",
  card: "#202020",
  text: "#FFFFFF",
  secondaryText: "#B3B3B3",
  primary: "#E02020",
  border: "#383838",
  error: "#FF7777",
  success: "#7BD88F",
} as const;

export const themeStyles = StyleSheet.create({
  text: { color: colors.text },
  secondaryText: { color: colors.secondaryText },
  error: { color: colors.error },
  success: { color: colors.success },
  input: {
    backgroundColor: colors.secondaryBackground,
    borderColor: colors.secondaryText,
    borderWidth: 1,
    borderRadius: 4,
    color: colors.text,
    padding: 10,
  },
  button: {
    alignItems: "center",
    borderRadius: 4,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  buttonText: { color: colors.text, fontWeight: "500", textAlign: "center", textTransform: "uppercase" },
  disabledText: { color: colors.secondaryText },
});

type ThemedButtonProps = Pick<ButtonProps,
  "title" | "onPress" | "disabled" | "accessibilityLabel" | "accessibilityState"
> & { color: typeof colors.primary | typeof colors.card };

export function Button({ title, onPress, disabled, accessibilityLabel, accessibilityState, color }: ThemedButtonProps) {
  const secondary = color === colors.card;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title.toUpperCase()}
      accessibilityState={{ ...accessibilityState, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        themeStyles.button,
        {
          backgroundColor: disabled ? colors.secondaryBackground :
            secondary && accessibilityState?.selected ? colors.border : color,
          borderColor: accessibilityState?.selected ? colors.text :
            secondary || disabled ? colors.border : colors.primary,
        },
      ]}
    >
      <Text style={[themeStyles.buttonText, disabled && themeStyles.disabledText]}>{title}</Text>
    </Pressable>
  );
}
