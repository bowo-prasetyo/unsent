# The family's shared words

Words more than one of the family's apps (Plumb, Intact, Unsaid, Unsent) show,
and how each language says them, so the same thing has the same name in all
four ([i18n-family.md](i18n-family.md), §5). **This file is the same in all four
repositories: change it in all four together.**

Status: **in use** means an app already ships it. **Proposed** means no app
uses it yet, so it needs a native speaker's review before it ships.
**Open** means the apps differ today and someone needs to pick one.

## The apps' names

Plumb, Intact, Unsaid and Unsent are never translated or transliterated.
Japanese puts particles after them: 「Unsaid で開く」.

Neither is **Instruments**, the page that lists all of Bowo Prasetyo's apps,
which each app links to: "Instruments, all apps by Bowo Prasetyo",
"Instruments, semua aplikasi Bowo Prasetyo", 「Instruments：Bowo Prasetyo のアプリ一覧」.

## Common words

| English | Indonesian | Japanese | Status | Notes |
|---|---|---|---|---|
| File | berkas | ファイル | in use (Plumb, Intact) | Intact's ribbon tab stays *File*, as in Word's Indonesian |
| Folder | folder | フォルダー | in use (Plumb) | Japanese keeps the long vowel mark (ー), as Microsoft's style does |
| Document | dokumen | ドキュメント | in use (Plumb, Intact) | Intact's Japanese says 文書, as Word does (白紙の文書, 文書の保護) |
| Draft | draf | 下書き | in use (Plumb) | |
| Untitled | Tanpa judul (file names: `tanpa-judul`) | 無題 | in use (Plumb, Intact) | |
| Open | Buka | 開く | in use (Plumb, Intact) | |
| Open in Unsaid | Buka di Unsaid | Unsaid で開く | in use (Plumb) | the same for every app's name |
| Save | Simpan | 保存 | in use (Plumb, Intact) | |
| Save as… | Simpan sebagai… | 名前を付けて保存… | in use (Plumb) | |
| Download | Unduh | ダウンロード | in use (Plumb, Intact) | |
| Download a copy | Unduh salinan | コピーをダウンロード | in use (Plumb) | |
| Export / Import | Ekspor / Impor | 書き出す / 読み込む | in use (Plumb) | |
| Backup | cadangan | バックアップ | in use (Plumb) | |
| Print | Cetak | 印刷 | in use (Plumb, Intact) | |
| Rename | Ganti nama | 名前を変更 | in use (Plumb) | |
| Copy | Salin | コピー | in use (Intact) | |
| Cancel | Batal | キャンセル | in use (Plumb, Intact) | |
| Close | Tutup | 閉じる | in use (Plumb, Intact) | |
| OK | OK | OK | in use (Plumb) | |
| Undo | Urungkan | 元に戻す | in use (Plumb, Intact) | decided: not Batalkan (Word's word, and close to Batal, Cancel) |
| Redo | Ulangi | やり直す | in use (Plumb, Intact) | |
| Find | Cari | 検索 | in use (Plumb, Intact) | decided: not Temukan (Word's word) |
| Reject (a change) | Tolak | 却下 | in use (Intact) | Japanese: not Word's 元に戻す, which is Undo; needs a native speaker's review |
| Replace | Ganti | 置換 | in use (Plumb, Intact) | |
| Settings | Pengaturan | 設定 | in use (Plumb) | |
| Help | Bantuan | ヘルプ | in use (Plumb, Intact) | |
| Language | Bahasa | 言語 | in use (Plumb, Intact) | |
| Same as the browser ({{language}}) | Sama dengan peramban ({{language}}) | ブラウザーと同じ（{{language}}） | in use (Plumb) | the first choice in every language menu |
| Browser | peramban | ブラウザー | in use (Plumb) | |
| Offline | Luring | オフライン | in use (Plumb) | |
| Private | privat | プライベート | in use (Plumb) | |
| Free (no cost) | gratis | 無料 | in use (Plumb) | |
| Label | label | ラベル | in use (Plumb) | |
| Version history | Riwayat versi | バージョン履歴 | in use (Plumb) | |
| Template | templat | テンプレート | in use (Intact: id) | |
| Device | perangkat | デバイス | in use (Intact: id) | |
| Password | kata sandi | パスワード | in use (Intact: id) | |

## Words for Unsaid and Unsent (proposed)

| English | Indonesian | Japanese | Status | Notes |
|---|---|---|---|---|
| Tool | alat | ツール | proposed | |
| Workflow | alur kerja | ワークフロー | proposed | |
| Step (of a workflow) | langkah | ステップ | proposed | |
| Your library | Pustaka Anda | ライブラリ | proposed | |
| Favourite | favorit | お気に入り | proposed | |
| Result | hasil | 結果 | proposed | |
| Drop files here | Letakkan berkas di sini | ここにファイルをドロップ | proposed | Intact already uses *letakkan* for drop |
| Never uploaded | tidak pernah diunggah | アップロードされません | proposed | the family's promise; keep it short and plain |
| Licences | Lisensi | ライセンス | proposed | |
| Page not found | Halaman tidak ditemukan | ページが見つかりません | proposed | |

## Style

- **Indonesian:** address the reader as *Anda*; use the verb's base form for
  buttons (*Simpan*, *Buka*); prefer the Indonesian word where it is in common
  use (*berkas*, *peramban*, *unduh*) and the loanword where it isn't (*folder*,
  *tab*).
- **Japanese:** polite form (です・ます) in sentences; buttons and menu items
  are plain nouns or dictionary-form verbs (保存, 開く); full-width brackets
  and quotes (（）「」) around words; ASCII for keys and code (`Ctrl+S`);
  no space between Japanese and a placeholder, except before a name in Latin
  letters (「Unsaid で開く」).
- **Both:** keep the ellipsis (…) where English has one, which says a dialog
  opens.
