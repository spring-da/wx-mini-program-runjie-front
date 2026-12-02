# 首页氛围素材

## 调试色样（2026-11-19）

内置 ImageGen 分别生成暖米色、苔绿和陶土橙三张布料示意图。导出为 768×512 JPEG，合计 353,990 字节。列表和详情根据原调试图片编号展示对应示意图。

| 色样 | 项目文件 |
| --- | --- |
| TEST-A01 暖米色 | `miniprogram/assets/fabric-demo-cream-v1.jpg` |
| TEST-A02 苔绿 | `miniprogram/assets/fabric-demo-sage-v1.jpg` |
| TEST-A03 陶土橙 | `miniprogram/assets/fabric-demo-clay-v1.jpg` |

三次生成使用同一构图提示，再分别加上下方的颜色描述。

```text
Generate one 3:2 landscape photorealistic studio photograph for a Chinese craft shop's illustrative upholstery swatch catalog, one sample only. The sole object is a single thick rectangular woven upholstery swatch shown in three-quarter overhead view, making a diagonal shape against a matte dark warm brown worktable. The near edge is folded back once with clear woven selvedge and a small visible crease, casting a sculptural soft shadow so no part reads as a flat color square. Show crisp coarse woven fibers in the center, keep medium design scale and high natural detail that is legible as a 150 × 95 pixel thumbnail. Entire fold and most corners appear within central crop. Controlled side light and realistic texture, retain a clear and even read of the base fabric color on the largest section. No people, props, multiple fabrics, objects, text, logos or mockup UI.

The single fabric is warm oatmeal beige, with natural ivory and tan yarns, approximate main diffuse color #DDD3BC, visibly lighter than the dark table.

The single fabric is muted moss sage green, approximate main diffuse color #84977E, with gray-green and dusty olive threads. Keep sage green distinct from table brown, restrained saturation.

The single fabric is earthy terracotta orange, approximate main diffuse color #C07E5E, with soft clay and copper yarns. Keep the color midtone warm clay with restrained saturation, not vivid red.
```

## 布料样本入口（2026-11-19）

内置 ImageGen 生成叠放布料封面。首页标注“布料示意”。项目文件为 `miniprogram/assets/fabric-swatches-v1.jpg`，导出为 576×384 JPEG，大小 83,481 字节。

```text
Create one landscape (3:2) photorealistic editorial asset for a small Chinese upholstery studio's mobile catalog cover. Tight overhead/three-quarter tabletop photograph of a fan of three or four actual-looking folded sofa-cover upholstery fabric swatches. Shapes and folded edges read instantly at a tiny 140x90 pixel thumbnail. Rich muted olive/moss woven cloth, warm terracotta/rust cloth, and creamy oatmeal natural cotton-linen cloth, with distinct large weave texture, tactile selvedge and clean layered folds, softly lit from upper left with clearly visible natural shadows. The fabric arrangement fills the middle 75 percent of the image, keep the key folds away from top and bottom so a wide landscape crop still shows all colors. Background warm dark walnut or shaded warm gray, visually separated from the light cloth. Refined independent craft shop, warm and authentic studio product photography, full-bleed composition, no hands, no furniture, no decorative props, no labels, no text, no logos or borders.
```

## 当前首页轮播（2026-11-17）

五张图片由内置 `image_gen.imagegen` 分别全新生成，无参考图片；已接入首页，继续标注“家居灵感示意”。完整提示词见 [HERO-PROMPTS.md](./HERO-PROMPTS.md)。导出为宽 1200px、保持原始比例的 JPEG，质量 85，五张合计 665808 字节（约 650KiB）。

| 风格     | 项目路径（相对项目根目录）               | 大小        |
| -------- | ---------------------------------------- | ----------- |
| 奶油原木 | `miniprogram/assets/hero-cream-v1.jpg`   | 107187 字节 |
| 现代极简 | `miniprogram/assets/hero-modern-v1.jpg`  | 116846 字节 |
| 复古中古 | `miniprogram/assets/hero-retro-v1.jpg`   | 168749 字节 |
| 清新田园 | `miniprogram/assets/hero-cottage-v1.jpg` | 146819 字节 |
| 中式雅居 | `miniprogram/assets/hero-chinese-v1.jpg` | 126207 字节 |

原始 PNG 保留在 `C:\Users\SpringDa\.codex\generated_images\01a1e95a-6b12-7730-a96c-7ae886b5eee7`，旧素材保留用于历史参考。

## 首版素材记录

- 用途：首页家居灵感图，页面标注“家居灵感示意”，不作为真实案例发布。
- 生成方式：内置 `image_gen.imagegen` 工具，全新生成，无参考图片。
- 生成日期：2026 年 11 月 16 日。
- 最终项目文件：`E:\WorkProject\mini-program\runjie-sofa\miniprogram\assets\hero-atelier-v2.jpg`。
- 导出：1040×780 JPEG，质量 87，164224 字节。原始生成 PNG 保留在 Codex 的 generated_images 目录。
- 图标：`miniprogram/assets/icons` 中的项目原生线性 SVG，统一 24×24 画布和 1.5 线宽。
- 织物色彩小样：用 WXSS 渐变表现纹理，并标注为配色灵感示意，实际可选布料由后台内容决定。

完整生成提示词：

```text
Use case: photorealistic-natural. Asset type: editorial hero photograph for a warm Chinese artisan sofa slipcover mini program named Runjie. Create a beautiful, quiet, tactile living-room scene, landscape 4:3 framing, no text. Main subject is a classic compact three-seat sofa with a beautifully fitted removable natural oatmeal linen slipcover, visible fine seams, rounded soft arms, relaxed but careful workmanship. A warm caramel linen cushion and muted olive cushion, a softly folded cream throw. Gentle afternoon sunlight from the left through an off-frame window casts soft organic shadows across an off-white plaster wall and light oak floor. Small low oak side table at the right with one simple ceramic vase and a slender leafy branch; textured flatwoven neutral rug. At the far left a light linen curtain, subtle. Carefully cropped editorial interior photography, eye-level slightly off-center composition with entire sofa visible; sofa occupies the center and lower two-thirds, clean upper wall space, quiet generous breathing room, believable proportions, 50mm lens, fine woven fabric texture, soft warm natural light, cream/oatmeal/olive/terracotta palette with restrained saturation. Feel human, intimate and attainable, like an independent home-textile studio journal, not a luxury palace or an advertisement. No people, no logos, no lettering, no watermarks, no price tags, no mockup UI. Output one single cohesive photograph.
```
