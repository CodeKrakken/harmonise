import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Animated, PanResponder, Pressable, StyleSheet, View } from "react-native";

function GigCardFaces({ header, expanded, front, back, hasUpdates, onClose, interactiveBack = false }: {
  header: (action?: { showBack: boolean; flip: () => void }) => ReactNode; expanded: boolean;
  front: ReactNode; back: ReactNode; hasUpdates: boolean; onClose: () => void; interactiveBack?: boolean;
}) {
  const [showBack, setShowBack] = useState(false);
  const [backHeight, setBackHeight] = useState(0);
  const flipped = useRef(false);
  const rotation = useRef(new Animated.Value(0)).current;
  const halfTurns = useRef(0);
  const enabled = useRef(false);
  enabled.current = expanded && hasUpdates;

  function reset() {
    rotation.stopAnimation();
    rotation.setValue(0);
    flipped.current = false;
    halfTurns.current = 0;
    setShowBack(false);
    setBackHeight(0);
  }

  function close() {
    reset();
    onClose();
  }

  function flip(next: boolean, direction = next ? 1 : -1) {
    if ((next && !enabled.current) || flipped.current === next) return;
    flipped.current = next;
    halfTurns.current += direction;
    setShowBack(next);
    Animated.timing(rotation, { toValue: halfTurns.current, duration: 350, useNativeDriver: true }).start();
  }

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      enabled.current && Math.abs(gesture.dx) >= 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderRelease: (_, gesture) => {
      if (!enabled.current) return;
      if (Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.5) return;
      if (Math.abs(gesture.dx) >= 24) flip(!flipped.current, gesture.dx > 0 ? 1 : -1);
    },
    onPanResponderTerminationRequest: () => true,
  }), [rotation]);

  useLayoutEffect(() => {
    if (!expanded || !hasUpdates) {
      reset();
    }
  }, [expanded, hasUpdates, rotation]);
  useEffect(() => () => rotation.stopAnimation(), [rotation]);

  const frontRotation = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] });
  const backRotation = rotation.interpolate({ inputRange: [0, 1], outputRange: ["-180deg", "0deg"] });
  return <View {...pan.panHandlers} testID={expanded ? "gig-card-faces" : undefined}>
    <Animated.View style={[styles.face, { minHeight: expanded && hasUpdates ? backHeight : 0,
      transform: [{ perspective: 1000 }, { rotateY: frontRotation }] }]}
      pointerEvents={showBack ? "none" : "auto"} accessibilityElementsHidden={showBack}
      importantForAccessibility={showBack ? "no-hide-descendants" : "auto"} testID={expanded ? "gig-card-front" : undefined}>
      {expanded && <Pressable style={styles.backdrop} onPress={close} accessible={false} testID="gig-card-front-close" />}
      {header(expanded && hasUpdates ? { showBack, flip: () => flip(!showBack) } : undefined)}
      {expanded && <View pointerEvents="box-none">{front}</View>}
    </Animated.View>
    {expanded && hasUpdates && <Animated.View style={[styles.face, styles.back, { transform: [{ perspective: 1000 }, { rotateY: backRotation }] }]}
      pointerEvents={showBack ? "auto" : "none"} accessibilityElementsHidden={!showBack}
      importantForAccessibility={!showBack ? "no-hide-descendants" : "auto"} testID="gig-card-back">
      {interactiveBack ? <>
        <View style={styles.accessibilityControls} pointerEvents="none" accessible accessibilityRole="none"
          accessibilityLabel="Gig activity controls" accessibilityHint="Use actions to show details or close the gig."
          accessibilityActions={[{ name: "showDetails", label: "Show gig details" }, { name: "closeGig", label: "Close gig" }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "showDetails") flip(false);
            else if (event.nativeEvent.actionName === "closeGig") close();
          }} />
        <View pointerEvents="box-none" style={styles.content} onLayout={(event) => setBackHeight(event.nativeEvent.layout.height)}>
          {back}
        </View>
      </> : <View style={styles.backPressable} accessible accessibilityRole="none"
        accessibilityHint="Swipe left or right to return to gig details."
        accessibilityActions={[{ name: "showDetails", label: "Show gig details" }, { name: "closeGig", label: "Close gig" }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "showDetails") flip(false);
          else if (event.nativeEvent.actionName === "closeGig") close();
        }}>
        <View style={styles.content} onLayout={(event) => setBackHeight(event.nativeEvent.layout.height)}>
          {back}
        </View>
      </View>}
    </Animated.View>}
  </View>;
}

const styles = StyleSheet.create({
  face: { backfaceVisibility: "hidden", gap: 8 },
  back: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  backPressable: { flex: 1 },
  backdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  accessibilityControls: { position: "absolute", width: 1, height: 1 },
  content: { gap: 8 },
});

export { GigCardFaces };
