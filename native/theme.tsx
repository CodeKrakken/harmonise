import { Pressable, StyleSheet, Text } from "react-native";
import type { ButtonProps, StyleProp, TextStyle, ViewStyle } from "react-native";

export const dashboardButtonHeight = 48;

export const colors = {
  background: "#000000",
  secondaryBackground: "#151515",
  card: "#202020",
  text: "#FFFFFF",
  secondaryText: "#B3B3B3",
  primary: "#E02020",
  filter: "#1760BD",
  filterBorder: "#0A3266",
  border: "#383838",
  error: "#FF7777",
  success: "#7BD88F",
  successButton: "#187642",
  successButtonBorder: "#0B4928",
  amber: "#FFBF47",
  amberButton: "#DEA039",
  amberButtonBorder: "#906825",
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
  dashboardButton: { height: dashboardButtonHeight, minHeight: dashboardButtonHeight, paddingHorizontal: 4, paddingVertical: 0 },
  buttonText: { color: colors.text, fontWeight: "500", textAlign: "center", textTransform: "uppercase" },
  disabledText: { color: colors.secondaryText },
});

type ThemedButtonProps = Pick<ButtonProps,
  "title" | "onPress" | "disabled" | "accessibilityLabel" | "accessibilityState"
> & { color: typeof colors.primary | typeof colors.card | typeof colors.filter | typeof colors.successButton | typeof colors.amberButton;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>; fitText?: boolean };

export function Button({ title, onPress, disabled, accessibilityLabel, accessibilityState, color, style, textStyle, fitText }: ThemedButtonProps) {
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
          borderColor: color === colors.filter && !disabled ? colors.filterBorder :
            color === colors.successButton && !disabled ? colors.successButtonBorder :
            color === colors.amberButton && !disabled ? colors.amberButtonBorder :
            accessibilityState?.selected ? colors.text :
            secondary || disabled ? colors.border : colors.primary,
        },
        style,
      ]}
    >
      <Text style={[themeStyles.buttonText, disabled && themeStyles.disabledText, textStyle]}
        numberOfLines={fitText ? 1 : undefined} adjustsFontSizeToFit={fitText} minimumFontScale={fitText ? 0.6 : undefined}>{title}</Text>
    </Pressable>
  );
}
