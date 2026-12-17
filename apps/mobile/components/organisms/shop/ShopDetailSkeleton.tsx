import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { GlassBackButton } from "@/components/ui/GlassBackButton";
import { SkeletonBone, SkeletonCircle } from "@/components/ui/Skeleton";
import { BORDER, WHITE } from "@/constants/colors";

interface Props {
  onBack: () => void;
  backLabel: string;
  loadingLabel: string;
}

export default function ShopDetailSkeleton({ onBack, backLabel, loadingLabel }: Props) {
  return (
    <SafeAreaView style={styles.root} edges={["top"]}>
      <View style={styles.header}>
        <GlassBackButton onPress={onBack} accessibilityLabel={backLabel} />
        <SkeletonBone width={88} height={40} borderRadius={20} />
      </View>

      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={loadingLabel}
        accessibilityState={{ busy: true }}
      >
        <View style={styles.nameArea}>
          <SkeletonBone width="44%" height={26} />
          <SkeletonBone width={34} height={14} />
        </View>

        <View style={styles.infoRow}>
          <SkeletonCircle size={20} />
          <View style={styles.body}>
            <SkeletonBone width="92%" height={14} />
          </View>
          <SkeletonCircle size={34} />
          <SkeletonCircle size={34} />
        </View>
        <View style={styles.infoDivider} />
        <View style={styles.infoRow}>
          <SkeletonCircle size={20} />
          <View style={styles.body}>
            <SkeletonBone width="52%" height={14} />
          </View>
          <SkeletonCircle size={34} />
          <SkeletonCircle size={34} />
        </View>

        <View style={styles.tabBar}>
          <View style={styles.tab}>
            <SkeletonBone width={42} height={14} />
          </View>
          <View style={styles.tab}>
            <SkeletonBone width={42} height={14} />
          </View>
        </View>

        <View style={styles.products}>
          <View style={styles.productRow}>
            <SkeletonBone width={64} height={64} borderRadius={10} />
            <View style={styles.productInfo}>
              <SkeletonBone width="52%" height={14} />
              <SkeletonBone width="29%" height={12} />
            </View>
          </View>
          <View style={styles.productRow}>
            <SkeletonBone width={64} height={64} borderRadius={10} />
            <View style={styles.productInfo}>
              <SkeletonBone width="40%" height={14} />
              <SkeletonBone width="23%" height={12} />
            </View>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: WHITE },
  header: {
    height: 48,
    paddingTop: 8,
    paddingHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  nameArea: {
    marginTop: 36,
    marginHorizontal: 16,
    height: 42,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  infoRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  body: { flex: 1 },
  infoDivider: {
    marginHorizontal: 16,
    height: StyleSheet.hairlineWidth,
    backgroundColor: BORDER,
  },
  tabBar: {
    marginTop: 8,
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: BORDER,
  },
  tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center" },
  products: { paddingHorizontal: 16, paddingTop: 16, gap: 22 },
  productRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  productInfo: { flex: 1, gap: 10 },
});
