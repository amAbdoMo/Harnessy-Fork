import Constants from "expo-constants";

const appVariant = Constants.expoConfig?.extra?.appVariant;

export const HAS_HARNESSY_BRAND = appVariant === "preview";
export const MOBILE_BRAND_NAME = HAS_HARNESSY_BRAND ? "Harnessy" : "T3 Code";

export const MOBILE_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../../../assets/dev/blueprint-ios-1024.png")
    : HAS_HARNESSY_BRAND
      ? require("../../assets/workbench-icon.png")
      : require("../../../../assets/prod/black-ios-1024.png");
