import type { StoredTab } from '@/types/tab';

export const DEMO_SCORES: StoredTab[] = [
  {
    id: 'demo-sunrise-arpeggio',
    title: 'Sunrise Arpeggio Study',
    artist: 'GP Tab Studio (Original CC0)',
    fileName: 'sunrise-arpeggio.tex',
    format: 'tex',
    trackCount: 1,
    bpm: 92,
    favorite: false,
    isDemo: true,
    tags: ['原声指弹', '分解和弦', '入门推荐'],
    description: '原创 C 大调指弹分解和弦练习曲（CC0 无版权），适合熟悉自动滚屏、循环与指板跟随。',
    createdAt: 1,
    lastOpenedAt: 1,
    tex: `\\title "Sunrise Arpeggio Study"
\\subtitle "Original Fingerstyle Practice Piece (CC0)"
\\artist "GP Tab Studio"
\\tempo 92
\\track ("Acoustic Guitar" "AG")
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
\\instrument acousticguitarsteel
\\ts (4 4)
\\section "Intro"
:8 3.5{ch "C"} 2.4 0.3 1.2 0.1 1.2 0.3 2.4 |
3.6{ch "G"} 2.5 0.4 0.3 3.1 0.2 0.3 0.4 |
0.5{ch "Am"} 2.4 2.3 1.2 0.1 1.2 2.3 2.4 |
1.6{ch "Fmaj7"} 3.5 3.4 2.3 0.1 1.2 2.3 3.4 |
\\section "Cadence"
0.4{ch "Dm7"} 2.3 1.2 1.1 3.1 1.1 1.2 2.3 |
3.6{ch "G7"} 2.5 0.4 0.3 1.1 0.2 0.3 0.4 |
\\section "Outro"
(3.5 2.4 0.3 1.2).4{ch "C"} :8 0.1 1.2 0.3 2.4 3.5 0.3 |
(3.5 2.4 0.3 1.2 0.1).1 |`,
  },
  {
    id: 'demo-blues-rock-groove',
    title: 'Midnight Blues Groove',
    artist: 'GP Tab Studio (Original CC0)',
    fileName: 'midnight-blues-groove.tex',
    format: 'tex',
    trackCount: 2,
    bpm: 108,
    favorite: false,
    isDemo: true,
    tags: ['多音轨', '电吉他 + 贝斯', '蓝调摇滚'],
    description: '原创双音轨（主音电吉他 + 贝斯）A 小调五声音阶律动，适合体验音轨混音器、独奏/静音功能。',
    createdAt: 2,
    lastOpenedAt: 2,
    tex: `\\title "Midnight Blues Groove"
\\subtitle "Original 2-Track Electric + Bass Practice (CC0)"
\\artist "GP Tab Studio"
\\tempo 108
\\track ("Overdrive Lead" "Gt")
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
\\instrument overdrivenguitar
\\ts (4 4)
\\section "Riff A"
:8 5.6{ch "Am7"} 8.6 5.5 7.5 5.4 7.4 5.3 7.3 |
8.2 5.2 7.3 5.3 7.4 5.4 7.5 5.5 |
\\section "IV Chord"
5.5{ch "Dm7"} 8.5 5.4 7.4 5.3 7.3 8.2 5.2 |
8.1 5.1 8.2 5.2 7.3 5.3 7.4 5.4 |
\\section "Turnaround"
7.5{ch "E7"} 9.4 7.3 9.3 8.2 9.3 7.3 9.4 |
5.3{ch "Am"} 7.3 5.2 8.2 (5.1 8.2).4 5.1.4 |
:8 8.2 5.2 7.3 5.3 7.4 5.4 7.5 5.6 |
(5.6 7.5 7.4 5.3).1 |

\\track ("Electric Bass" "Bs")
\\staff {score tabs}
\\tuning (G2 D2 A1 E1)
\\instrument electricbassfinger
\\ts (4 4)
:4 5.4 5.4 7.3 5.4 |
5.4 8.4 7.4 5.4 |
5.3 5.3 7.2 5.3 |
5.3 8.3 7.3 5.3 |
7.3 7.3 9.2 7.3 |
5.4 5.4 7.3 5.4 |
5.4 7.3 8.3 7.3 |
5.4.1 |`,
  },
  {
    id: 'demo-spider-warmup',
    title: 'Spider Chromatic Warmup',
    artist: 'GP Tab Studio (Original CC0)',
    fileName: 'spider-warmup.tex',
    format: 'tex',
    trackCount: 1,
    bpm: 100,
    favorite: false,
    isDemo: true,
    tags: ['基本功', '爬格子', '提速练习'],
    description: '经典半音阶爬格子与跨弦热身，推荐配合底部“渐进提速练琴模式”从 60% 练到 120%。',
    createdAt: 3,
    lastOpenedAt: 3,
    tex: `\\title "Spider Chromatic Warmup"
\\subtitle "1-2-3-4 Alternate Picking & Crossing Exercise"
\\artist "GP Tab Studio"
\\tempo 100
\\track ("Clean Electric" "Gt")
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
\\instrument electricguitarclean
\\ts (4 4)
\\section "Ascending"
:16 5.6 6.6 7.6 8.6 5.5 6.5 7.5 8.5 5.4 6.4 7.4 8.4 5.3 6.3 7.3 8.3 |
5.2 6.2 7.2 8.2 5.1 6.1 7.1 8.1 8.1 7.1 6.1 5.1 8.2 7.2 6.2 5.2 |
\\section "Descending"
8.3 7.3 6.3 5.3 8.4 7.4 6.4 5.4 8.5 7.5 6.5 5.5 8.6 7.6 6.6 5.6 |
\\section "Pattern 1-3-2-4"
5.6 7.6 6.6 8.6 5.5 7.5 6.5 8.5 5.4 7.4 6.4 8.4 5.3 7.3 6.3 8.3 |
5.2 7.2 6.2 8.2 5.1 7.1 6.1 8.1 9.1 8.1 7.1 6.1 9.2 8.2 7.2 6.2 |
5.6.2 (5.6 7.5 7.4 6.3 5.2 5.1).2 |`,
  },
  {
    id: 'demo-baroque-em-etude',
    title: 'Baroque Waltz Etude in Em',
    artist: 'GP Tab Studio (Original CC0)',
    fileName: 'baroque-waltz-em.tex',
    format: 'tex',
    trackCount: 1,
    bpm: 112,
    favorite: false,
    isDemo: true,
    tags: ['古典尼龙弦', '3/4 拍', '右手指法'],
    description: '原创 3/4 拍巴洛克风格 E 小调古典练习曲（CC0），适合练习古典右手 p-i-m-a 分解。',
    createdAt: 4,
    lastOpenedAt: 4,
    tex: `\\title "Baroque Waltz Etude in E Minor"
\\subtitle "Original Classical Right-Hand Study (CC0)"
\\artist "GP Tab Studio"
\\tempo 112
\\track ("Nylon Guitar" "Cl")
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
\\instrument acousticguitarnylon
\\ts (3 4)
\\section "Theme A"
:8 0.6{ch "Em"} 0.3 0.2 0.1 0.2 0.3 |
0.6 0.3 0.2 3.1 0.2 0.3 |
0.5{ch "Am"} 2.3 1.2 0.1 1.2 2.3 |
0.5 2.3 1.2 5.1 1.2 2.3 |
\\section "Dominant & Resolve"
2.5{ch "B7"} 2.3 0.2 2.1 0.2 2.3 |
2.5 2.3 0.2 3.1 2.1 0.1 |
0.6{ch "Em"} 2.4 0.3 0.2 0.1 0.2 |
(0.6 2.5 2.4 0.3 0.2 0.1).2{d} |`,
  },
];

export const ALPHATEX_STARTER_TEMPLATE = `\\title "My Practice Riff"
\\subtitle "Created in GP Tab Studio"
\\artist "Me"
\\tempo 110
\\track ("Electric Guitar" "Gt")
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
\\instrument electricguitarclean
\\ts (4 4)
\\section "Main Riff"
:8 0.6 3.6 5.6 0.6 3.6 6.6 5.6 0.6 |
0.5 2.5 3.5 5.5 3.5 2.5 0.5 3.6 |
\\section "Chorus"
(0.6 2.5 2.4).2 (3.6 5.5 5.4).2 |
(5.6 7.5 7.4).1 |`;
