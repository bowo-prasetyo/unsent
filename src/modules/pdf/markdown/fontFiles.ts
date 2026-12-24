/** The font files Markdown to PDF uses (see fonts.ts). Kept apart so vite.config.ts can copy them into the build. */

export type Face = 'sans' | 'sansBold' | 'sansItalic' | 'sansBoldItalic' | 'mono' | 'cjk' | 'cjkBold';

export interface FontFile {
  /** The file's name in the build, under assets/fonts/. */
  file: string;
  /** Where it is in node_modules. */
  source: string;
}

export const FONT_FILES: Record<Face, FontFile> = {
  sans: { file: 'NotoSans-Regular.ttf', source: '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf' },
  sansBold: { file: 'NotoSans-Bold.ttf', source: '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf' },
  sansItalic: { file: 'NotoSans-Italic.ttf', source: '@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf' },
  sansBoldItalic: { file: 'NotoSans-BoldItalic.ttf', source: '@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf' },
  mono: { file: 'NotoSansMono-Regular.ttf', source: '@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf' },
  cjk: { file: 'NotoSansJP-Regular.ttf', source: '@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf' },
  cjkBold: { file: 'NotoSansJP-Bold.ttf', source: '@expo-google-fonts/noto-sans-jp/700Bold/NotoSansJP_700Bold.ttf' },
};
