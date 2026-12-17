import { useEffect, useState } from "react";
import {
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fetchShopExternalProfiles, type ShopExternalProfile } from "@gacha-map/shared";
import * as Linking from "expo-linking";
import { useTranslation } from "react-i18next";
import { TEXT_BODY, TEXT_GRAY } from "@/constants/colors";
import { infoStyles } from "./shop-info.styles";

const PROVIDERS = ["naver", "instagram"] as const;
const PROFILE_URL = {
  naver: /^https:\/\/m\.place\.naver\.com\/place\/\d{3,30}\/home$/u,
  instagram: /^https:\/\/www\.instagram\.com\/[a-z0-9._]{1,30}\/$/u,
};

export default function ShopExternalChannels({
  apiBase,
  shopId,
}: {
  apiBase: string;
  shopId: string;
}) {
  const [profiles, setProfiles] = useState<ShopExternalProfile[]>([]);

  useEffect(() => {
    if (!apiBase) return;

    const request = new AbortController();
    const deadline = setTimeout(() => request.abort(), 10_000);

    fetchShopExternalProfiles(apiBase, shopId, request.signal)
      .then((result) => {
        if (!request.signal.aborted && Array.isArray(result)) setProfiles(result);
      })
      .catch(() => {
        // A failed optional lookup leaves the section hidden.
      })
      .finally(() => clearTimeout(deadline));

    return () => {
      clearTimeout(deadline);
      request.abort();
    };
  }, [apiBase, shopId]);

  const channels = PROVIDERS.flatMap((provider) => {
    const profile = profiles.find((entry) => entry?.provider === provider &&
      typeof entry.profile_url === "string" && PROFILE_URL[provider].test(entry.profile_url));
    return profile ? [profile] : [];
  });

  if (!channels.length) return null;

  return (
    <View>
      {channels.map((profile) => (
        <ChannelRow key={profile.provider} profile={profile} />
      ))}
    </View>
  );
}

function ChannelRow({ profile }: { profile: ShopExternalProfile }) {
  const { t } = useTranslation();
  const isInstagram = profile.provider === "instagram";
  const label = t(isInstagram ? "shop.externalChannels.instagram" : "shop.externalChannels.naver");
  const username = isInstagram && profile.username ? `@${profile.username}` : null;
  const sharedAccount = isInstagram && profile.is_shared ? t("shop.externalChannels.sharedAccount") : null;
  const detail = [username, sharedAccount].filter(Boolean).join(" · ");

  return (
    <>
      <View style={infoStyles.divider} />
      <TouchableOpacity
        style={infoStyles.row}
        accessibilityRole="link"
        accessibilityLabel={detail ? `${label}, ${detail}` : label}
        activeOpacity={0.7}
        onPress={() => {
          void Linking.openURL(profile.profile_url).catch(() => {
            Alert.alert(t("shop.externalChannels.openError"));
          });
        }}
      >
        <Ionicons
          name={isInstagram ? "logo-instagram" : "location-outline"}
          size={18}
          color={TEXT_GRAY}
          style={infoStyles.rowIcon}
        />
        <View style={styles.labelColumn}>
          <Text style={[infoStyles.rowText, styles.label]}>{label}</Text>
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        </View>
        <View style={infoStyles.iconBtn}>
          <Ionicons name="arrow-up-outline" size={16} color={TEXT_GRAY} style={styles.externalArrow} />
        </View>
      </TouchableOpacity>
    </>
  );
}

const styles = StyleSheet.create({
  labelColumn: { flex: 1, gap: 2 },
  label: { flex: 0 },
  detail: { color: TEXT_BODY, fontSize: 12 },
  externalArrow: { transform: [{ rotate: "45deg" }] },
});
