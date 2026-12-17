import { StyleSheet } from "react-native";
import { BORDER, GRAY_100, TEXT_DARK } from "@/constants/colors";

export const infoStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  rowIcon: {
    width: 20,
  },
  rowText: {
    flex: 1,
    fontSize: 14,
    color: TEXT_DARK,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: GRAY_100,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: BORDER,
    marginHorizontal: 16,
  },
});
