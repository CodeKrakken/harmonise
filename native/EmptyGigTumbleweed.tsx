import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from "react-native";

import tumbleweed from "./assets/tumbleweed.png";

const size = 72;

function EmptyGigTumbleweed({ active }: { active: boolean }) {
  const [width, setWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState<boolean>();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let mounted = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      changed = true;
      setReduceMotion(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted && !changed) setReduceMotion(enabled);
    }).catch((error: unknown) => {
      console.warn("Could not check the reduce motion setting.", error);
      if (mounted && !changed) setReduceMotion(true);
    });
    return () => { mounted = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    if (!active || reduceMotion !== false || width <= 0) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.delay(2500),
      Animated.timing(progress, {
        toValue: 1, duration: (width + size) / 90 * 1000, easing: Easing.linear,
        useNativeDriver: true, isInteraction: false,
      }),
      Animated.timing(progress, { toValue: 0, duration: 0, useNativeDriver: true, isInteraction: false }),
    ]));
    animation.start();
    return () => { animation.stop(); progress.setValue(0); };
  }, [active, progress, reduceMotion, width]);

  const travel = progress.interpolate({ inputRange: [0, 1], outputRange: [-size, width] });
  const rotation = progress.interpolate({
    inputRange: [0, 1], outputRange: ["0deg", `${(width + size) / (Math.PI * size) * 360}deg`],
  });
  return <View style={styles.empty} testID="empty-gig-state" accessible
    accessibilityLabel="No gigs match the selected filters."
    onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {width > 0 && reduceMotion !== undefined && <Animated.Image source={tumbleweed}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.tumbleweed, { transform: [
        { translateX: reduceMotion ? (width - size) / 2 : travel },
        { rotate: reduceMotion ? "0deg" : rotation },
      ] }]} />}
  </View>;
}

const styles = StyleSheet.create({
  empty: { flex: 1, justifyContent: "center", overflow: "hidden" },
  tumbleweed: { width: size, height: size },
});

export { EmptyGigTumbleweed };
