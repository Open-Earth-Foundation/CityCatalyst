"use client";

// These typography components use CityCatalyst's custom Chakra tokens
// (e.g. body.lg, display.md, content.tertiary) from appTheme, provided in
// src/app/providers.tsx. A default Chakra system does not render them correctly.

export {
  BodyXLarge,
  BodyLarge,
  BodyMedium,
  BodySmall,
} from "./package/Texts/Body";
export {
  ButtonSmall,
  ButtonMedium,
} from "./package/Texts/Button";
export {
  DisplaySmall,
  DisplayMedium,
  DisplayLarge,
} from "./package/Texts/Display";
export {
  HeadlineSmall,
  HeadlineMedium,
  HeadlineLarge,
} from "./package/Texts/Headline";
export { LabelLarge, LabelMedium, LabelSmall } from "./package/Texts/Label";
export { Overline } from "./package/Texts/Overline";
export {
  TitleLarge,
  TitleMedium,
  TitleSmall,
} from "./package/Texts/Title";

export { CCTerraButton } from "./package/Button/CCTerraButton";

export type { TFunction } from "i18next";
export type { TextProps, HeadingProps } from "@chakra-ui/react";


