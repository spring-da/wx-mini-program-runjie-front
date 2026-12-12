// Connects only to a dedicated headless Chrome instance started for local review.
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { spawn } = require('child_process')
const output = path.resolve(process.env.PREVIEW_OUTPUT || '.cache/style-preview')
const profile = fs.mkdtempSync(path.join(output, 'review-browser-'))
const chrome =
  process.env.PREVIEW_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const browser = spawn(
  chrome,
  [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    '--window-size=1200,1100',
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { windowsHide: true, stdio: 'ignore' },
)
let browserError
browser.on('error', (e) => {
  browserError = e
})
async function connect() {
  for (let n = 0; n < 100; n++) {
    if (browserError) throw browserError
    try {
      const port = fs
        .readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8')
        .split(/\r?\n/)[0]
      const targets = await fetch('http://127.0.0.1:' + port + '/json/list').then((r) => r.json())
      return targets.find((t) => t.type === 'page').webSocketDebuggerUrl
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  throw new Error('Local preview browser did not start')
}
;(async () => {
  const socket = new WebSocket(await connect())
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const data = JSON.parse(event.data)
    if (data.id && pending.has(data.id)) {
      const task = pending.get(data.id)
      pending.delete(data.id)
      clearTimeout(task.timer)
      if (data.error) task.reject(new Error(data.error.message))
      else task.resolve(data.result)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const key = ++id
      const timer = setTimeout(() => {
        pending.delete(key)
        reject(new Error('Preview command timed out: ' + method))
      }, 10000)
      pending.set(key, { resolve, reject, timer })
      socket.send(JSON.stringify({ id: key, method, params }))
    })
  try {
    await send('Page.enable')
    for (const width of process.env.PREVIEW_WIDTHS
      ? process.env.PREVIEW_WIDTHS.split(',').map(Number)
      : [375, 320, 390, 430]) {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height: { 320: 568, 375: 667, 390: 844, 430: 932 }[width],
        deviceScaleFactor: 1,
        mobile: true,
      })
      let homeLayout
      for (const name of ['workbench-lock', 'workbench-home', 'workbench-content', 'workbench-fabrics',
        'workbench-orders', 'workbench-comments', 'workbench-moderation', 'workbench-carousel', 'workbench-carousel-short', 'workbench-editor', 'workbench-settings',
        'workbench-settings-error', 'workbench-settings-wechat', 'index-service-wechat', 'consult-success-wechat', 'inquiry-detail-no-phone',
        'detail-case-preview', 'detail-community', 'detail-compare-split', 'detail-wechat-sheet', 'detail-poster', 'favorites-content', 'mine-viewport-mismatch', 'consult-location', ...(width === 375
        ? [
            'index',
            'catalog',
            'catalog-fabric',
            'catalog-fabric-content',
            'catalog-fabric-missing',
            'detail-fabric-long',
            'detail-fabric-clay',
            'inquiry-detail',
            'inquiry-supplement',
            'inquiry-reply',
            'consult',
            'mine',
            'index-content',
            'index-loading',
            'index-error',
            'index-modern',
            'index-retro',
            'catalog-content',
            'catalog-filter',
            ...(fs.existsSync(path.join(output, 'catalog-real-' + width + '.html'))
              ? ['catalog-real', 'detail-real', 'editor-real']
              : []),
            'index-about',
            'index-service',
            'consult-preferences',
            'consult-privacy',
            'consult-filled',
            'consult-photos',
            'consult-success',
            'mine-content',
            'mine-admin',
            'mine-account',
            'mine-admin-empty',
            'mine-records',
            'mine-service',
            'mine-loading',
            'mine-error',
          ]
        : [
            'index',
            'index-content',
            'index-loading',
            'index-error',
            'index-about',
            'index-service',
            'catalog',
            'catalog-fabric',
            'catalog-fabric-content',
            'catalog-fabric-missing',
            'detail-fabric-long',
            'detail-fabric-clay',
            'inquiry-detail',
            'inquiry-supplement',
            'inquiry-reply',
            'consult',
            'consult-filled',
            'consult-preferences',
            'consult-privacy',
            'consult-photos',
            'consult-success',
            'mine',
            'mine-content',
            'mine-admin',
            'mine-account',
            'mine-admin-empty',
            'mine-service',
            'mine-loading',
            'mine-error',
            'catalog-filter',
            ...(fs.existsSync(path.join(output, 'catalog-real-' + width + '.html'))
              ? ['catalog-real', 'detail-real', 'editor-real']
              : []),
          ])]) {
        await send('Page.navigate', {
          url: pathToFileURL(path.join(output, name + '-' + width + '.html')).href,
        })
        await new Promise((r) => setTimeout(r, 150))
        await send('Runtime.evaluate', {
          expression:
            'document.fonts.ready.then(()=>Promise.all(Array.from(document.images).map(i=>i.decode().catch(()=>{}))))',
          awaitPromise: true,
        })
        await send('Runtime.evaluate', { expression: 'window.fitPreviewTagline?.()' })
        await send('Runtime.evaluate', { expression: 'window.fitPreviewScreen?.()' })
        await send('Runtime.evaluate', {
          expression:
            'Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})))',
          awaitPromise: true,
        })
        const { result } = await send('Runtime.evaluate', {
          expression:
            'JSON.stringify({viewport:innerWidth,document:document.documentElement.scrollWidth,font:getComputedStyle(document.body).fontFamily,missingImages:Array.from(document.images).filter(i=>!i.naturalWidth).length})',
          returnByValue: true,
        })
        const metrics = JSON.parse(result.value)
        if (metrics.document > width + 1 || metrics.missingImages) {
          throw new Error(name + '-' + width + ' layout failed: ' + result.value)
        }
        const layoutEnd = {
          'inquiry-detail': '.inquiry-refresh-note',
          'inquiry-detail-no-phone': '.inquiry-refresh-note',
          'inquiry-supplement': '.inquiry-detail .section:last-child',
          'workbench-editor': '.editor-delete',
          'workbench-carousel': '.manage-page .carousel-card:last-child',
          'workbench-settings': '.manage-page .manage-block:last-child',
          'workbench-settings-error': '.manage-page .manage-block:last-child',
          'workbench-settings-wechat': '.manage-page .manage-block:last-child',
          'detail-fabric-long': '.detail-content .note',
          'detail-community': '.community',
        }[name]
        if (layoutEnd) {
          const bounds = await send('Runtime.evaluate', {
            expression: `JSON.stringify((()=>{
              const scroll = document.querySelector('.action-scroll');
              const footer = document.querySelector('.action-screen > .fixed-action,.action-screen > .manage-footer');
              const last = document.querySelector(${JSON.stringify(layoutEnd)});
              if (!last || !scroll) return { missingEnd: true };
              const originalHeight = scroll.clientHeight;
              if (footer) footer.style.paddingBottom = '34px';
              scroll.scrollTop = scroll.scrollHeight;
              const area = scroll.getBoundingClientRect(), edge = last.getBoundingClientRect();
              const action = footer?.getBoundingClientRect();
              const visible = edge.bottom <= area.bottom + 1 && edge.bottom > area.top;
              return {
                visible,
                footerFits: action ? area.bottom <= action.top + 1 && action.bottom <= innerHeight + 1 : Math.abs(area.bottom - innerHeight) <= 1,
                followsFooterHeight: !footer || scroll.clientHeight < originalHeight,
                hasFooter: !!footer,
              };
            })())`,
            returnByValue: true,
          })
          const { visible, footerFits, followsFooterHeight, hasFooter } = JSON.parse(bounds.result.value)
          const expectedFooter = !['inquiry-supplement', 'inquiry-detail-no-phone'].includes(name)
          if (!visible || !footerFits || !followsFooterHeight || hasFooter !== expectedFooter)
            throw new Error(name + '-' + width + ': bottom content is obstructed: ' + bounds.result.value)
          await send('Runtime.evaluate', {
            expression: "const footer = document.querySelector('.action-screen > .fixed-action,.action-screen > .manage-footer'); if (footer) footer.style.paddingBottom = ''; document.querySelector('.action-scroll').scrollTop = 0",
          })
        }
        if (['index', 'index-about', 'index-service'].includes(name)) {
          const bounds = await send('Runtime.evaluate', {
            expression: `JSON.stringify((()=>{
              const home=document.querySelector('.home');
              const blocks=[home,...home.querySelectorAll('.atelier-nav,.home-body > *')];
              const layout=blocks.map(block=>{const r=block.getBoundingClientRect();return [r.x,r.y,r.width,r.height]});
              const tabBar=document.querySelector('.native-tabs').getBoundingClientRect();
              const sheet=document.querySelector('.sheet-panel')?.getBoundingClientRect();
              return {layout, tabTop:tabBar.top, tabHeight:tabBar.height, sheetBottom:sheet?.bottom};
            })())`,
            returnByValue: true,
          })
          const { layout, tabTop, tabHeight, sheetBottom } = JSON.parse(bounds.result.value)
          if (name === 'index') homeLayout = JSON.stringify(layout)
          else if (JSON.stringify(layout) !== homeLayout || tabHeight === 0 || Math.abs(sheetBottom - tabTop) > 1)
            throw new Error(name + '-' + width + ': sheet changes home layout or overlaps tab bar')
        }
        const checks = await send('Runtime.evaluate', {
          expression: `JSON.stringify((()=>{
            const failures=[];
            const mineStateButton=document.querySelector('.mine-state button');
            const mineTools=document.querySelector('.my-tools');
            if(mineStateButton&&mineTools){const a=mineStateButton.getBoundingClientRect(),b=mineTools.getBoundingClientRect();if(a.bottom>b.top+1&&a.top<b.bottom-1)failures.push('empty inquiry action overlaps tools');}
            if(mineTools){
              const tabs=document.querySelector('.native-tabs').getBoundingClientRect();
              const tools=mineTools.getBoundingClientRect();
              if(tools.top<91||tools.bottom>tabs.top+1) failures.push('inquiry tools are outside the visible page');
              for(const button of mineTools.querySelectorAll('button')){
                const bounds=button.getBoundingClientRect();
                if(bounds.width<44||bounds.height<44||(!document.querySelector('.sheet-panel')&&!mineTools.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2))))
                  failures.push('inquiry tools cannot be reached');
              }
            }
            if (${JSON.stringify(name)}.startsWith('workbench-carousel')) {
              const crop = document.querySelector('.slide-preview');
              const photo = crop?.querySelector('.slide-full');
              const bounds = crop?.getBoundingClientRect();
              const short = ${JSON.stringify(name)}.endsWith('-short');
              const ratio = short ? 13 / 4 : 5 / 3;
              if (!photo || !bounds?.height || Math.abs(bounds.width / bounds.height - ratio) > 0.04 ||
                getComputedStyle(photo).objectFit !== 'cover') failures.push('carousel crop ratio or fit');
              const buttons = Array.from(document.querySelectorAll('.slide-crop-options button'));
              const selected = buttons.filter(button => button.getAttribute('aria-pressed') === 'true');
              if (selected.length !== 1 || selected[0]?.dataset.shape !== (short ? 'short' : 'regular') ||
                buttons.length !== 2 || buttons.some(button => button.offsetWidth < 44 || button.offsetHeight < 44)) {
                failures.push('carousel crop controls');
              }
            }
            const cover = document.querySelector('.editor-main-photo .editor-photo-image');
            if (${JSON.stringify(name)} === 'workbench-editor') {
              const ratio = cover ? cover.getBoundingClientRect().width / Math.max(cover.getBoundingClientRect().height, 1) : 0;
              if (!cover || getComputedStyle(cover).objectFit !== 'cover' || Math.abs(ratio - 4 / 3) > 0.15) {
                failures.push('case cover is not 4:3 full-bleed');
              }
              for (const chips of document.querySelectorAll('.editor-style-chips')) {
                const next = chips.nextElementSibling;
                if (next && next.matches('.input')) {
                  if (next.getBoundingClientRect().top - chips.getBoundingClientRect().bottom < 10) {
                    failures.push('editor preset chips too close to input');
                  }
                }
              }
            }
            const mapButton=document.querySelector('.choose-map');
            if(mapButton){
              const bounds=mapButton.getBoundingClientRect();
              const address=document.querySelector('#consult-village input,#consult-village .chosen-map').getBoundingClientRect();
              const panel=document.querySelector('#consult-village');
              const spacing=getComputedStyle(panel);
              const innerWidth=panel.clientWidth-parseFloat(spacing.paddingLeft)-parseFloat(spacing.paddingRight);
              if(bounds.height<44||bounds.width<44||address.top<bounds.bottom||address.width<innerWidth-1)
                failures.push('map action overlaps or narrows the address row');
            }
            if(${JSON.stringify(name)}==='detail-case-preview'){
              if(document.querySelector('.fixed-action,.detail-share,.reaction-bar,.community')||!document.querySelector('.photo-comparison [aria-pressed="true"][data-group="before"]')||!document.querySelector('.case-story'))
                failures.push('draft preview controls');
            }
            if(${JSON.stringify(name)}==='detail-community'){
              const header=document.querySelector('.detail-header');
              const share=document.querySelector('.detail-share');
              const title=document.querySelector('.detail-title');
              const gallery=document.querySelector('.case-feature');
              const reactions=document.querySelector('.reaction-bar');
              const story=document.querySelector('.case-story');
              const community=document.querySelector('.community');
              const bounds=el=>el.getBoundingClientRect();
              if(bounds(gallery).left>1||bounds(gallery).right<innerWidth-1||bounds(gallery).bottom>bounds(header).top+1)
                failures.push('case gallery is not full-bleed above header');
              if(share.getAttribute('open-type')!=='share'||bounds(share).height<44||bounds(share).left<bounds(title).right)
                failures.push('share overlaps the case heading');
              if(bounds(header).bottom>bounds(reactions).top+1||bounds(reactions).bottom>bounds(story).top+1||
                 bounds(story).bottom>bounds(community).top+1) failures.push('case sections overlap or are out of order');
              for(const button of reactions.querySelectorAll('button')){
                if(bounds(button).height<44||bounds(button).width<44||button.scrollWidth>button.clientWidth+1)
                  failures.push('reaction control is clipped');
              }
            }
            if(${JSON.stringify(name)}==='detail-compare-split'){
              const stage=document.querySelector('.compare-stage');
              const handleZone=document.querySelector('.compare-handle-zone');
              const divider=document.querySelector('.compare-divider');
              const beforeLayer=document.querySelector('.compare-before-layer');
              const tabs=[...document.querySelectorAll('.photo-comparison button')];
              const selectedSplit=document.querySelector('.comparison-button.selected[data-group="split"][aria-pressed="true"]');
              const header=document.querySelector('.detail-header');
              const reactionBar=document.querySelector('.reaction-bar');
              const reactionBtns=reactionBar?[...reactionBar.querySelectorAll('button')]:[];
              const bounds=el=>el.getBoundingClientRect();
              if(!stage||!handleZone||bounds(handleZone).width<70||!divider||!beforeLayer||!selectedSplit||document.querySelectorAll('.gallery-overlay').length!==1||bounds(stage).left>1||bounds(stage).right<innerWidth-1||bounds(stage).height<150)
                failures.push('split compare stage broken');
              if(tabs.length!==3||tabs.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1))
                failures.push('comparison buttons clipped');
              if(!reactionBar||document.querySelector('.detail-quick-bar')||reactionBtns.length!==4||bounds(reactionBar).top<bounds(header).bottom-1||reactionBtns.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1||Math.abs(bounds(b).top-bounds(reactionBtns[0]).top)>1))
                failures.push('detail consolidated action bar clipped or wrapped');
            }
            if(${JSON.stringify(name)}==='detail-wechat-sheet'){
              const qr=document.querySelector('.detail-wechat-card .wechat-qr-image');
              const btns=[...document.querySelectorAll('.sheet-content button')];
              if(!document.querySelector('.sheet-panel')||!qr||!qr.naturalWidth||btns.some(b=>b.getBoundingClientRect().height<44||b.scrollWidth>b.clientWidth+1))
                failures.push('detail wechat sheet broken');
            }
            if(${JSON.stringify(name)}==='detail-poster'){
              const dialog=document.querySelector('.poster-dialog');
              const preview=document.querySelector('.poster-preview');
              const close=document.querySelector('.poster-close');
              const actions=[...document.querySelectorAll('.poster-actions button')];
              const bounds=el=>el.getBoundingClientRect();
              if(!dialog||bounds(dialog).top<8||bounds(dialog).bottom>innerHeight-8||bounds(dialog).left<8||bounds(dialog).right>innerWidth-8)
                failures.push('poster dialog outside viewport');
              if(!preview||!preview.naturalWidth)
                failures.push('poster preview image missing');
              if(!close||bounds(close).width<44||bounds(close).height<44||actions.length!==2||actions.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1))
                failures.push('poster action buttons clipped');
            }
            if(${JSON.stringify(name)}==='workbench-home'){
              const remind=document.querySelector('.comment-remind-entry');
              const metrics=[...document.querySelectorAll('.overview-metric')];
              const popular=[...document.querySelectorAll('.popular-row')];
              const bounds=el=>el.getBoundingClientRect();
              if(!remind||bounds(remind).height<44||metrics.length!==3||popular.length!==3)
                failures.push('workbench overview layout incomplete');
              if(popular.some(row=>{const img=row.querySelector('.popular-thumb');return bounds(row).height<44||(img&&img.tagName==='IMG'&&!img.naturalWidth)||row.scrollWidth>row.clientWidth+1;}))
                failures.push('workbench popular row clipped or image missing');
            }
            if(${JSON.stringify(name)}==='workbench-content'){
              const cards=[...document.querySelectorAll('.content-card')];
              const pinned=document.querySelector('.status-pinned');
              const actions=[...document.querySelectorAll('.content-action-btn')];
              const bounds=el=>el.getBoundingClientRect();
              if(cards.length<2||!pinned||actions.length<2||actions.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1))
                failures.push('workbench content card pin actions clipped');
            }
            if(${JSON.stringify(name)}==='workbench-moderation'){
              const cards=[...document.querySelectorAll('.moderation-card')];
              const btns=[...document.querySelectorAll('.moderation-action-btn')];
              const bounds=el=>el.getBoundingClientRect();
              if(cards.length<2||btns.length<4||btns.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1))
                failures.push('workbench moderation cards clipped');
            }
            if(${JSON.stringify(name)}==='inquiry-reply'){
              const riskBtns=[...document.querySelectorAll('.risk-action-btn')];
              const bounds=el=>el.getBoundingClientRect();
              if(!document.querySelector('.order-trace-row')||riskBtns.length!==2||riskBtns.some(b=>bounds(b).height<44||bounds(b).width<44||b.scrollWidth>b.clientWidth+1))
                failures.push('admin order risk actions clipped');
              for(const presets of document.querySelectorAll('.note-presets')){
                const box=presets.nextElementSibling?.querySelector('.textarea-box');
                if(!box||bounds(box).top-bounds(presets).bottom<10)
                  failures.push('admin order preset chips too close to textarea');
              }
              for(const box of document.querySelectorAll('.textarea-box')){
                const ta=box.querySelector('textarea');
                if(!ta||bounds(ta).top-bounds(box).top<8||bounds(ta).left-bounds(box).left<10)
                  failures.push('admin order textarea inner padding collapsed');
              }
            }
            if(${JSON.stringify(name)}==='catalog-content'){
              const likes=[...document.querySelectorAll('.case-like-badge')].map(el=>el.textContent.trim());
              if(likes.join(',')!=='999+,999,0') failures.push('incorrect case like counts');
            }
            if(document.querySelector('.fabric-card .case-like-badge')) failures.push('like badge on fabric');
            for(const card of document.querySelectorAll('.case-card')){
              const bounds=card.getBoundingClientRect();
              const wrap=card.querySelector('.image-wrap');
              const frame=wrap.getBoundingClientRect();
              const meta=card.querySelector('.case-meta').getBoundingClientRect();
              const photo=wrap.querySelector('.cover');
              const badge=wrap.querySelector('.case-like-badge')?.getBoundingClientRect();
              if(badge && (badge.left<frame.left || badge.right>frame.right || badge.top<frame.top || badge.bottom>frame.bottom))
                failures.push('case like badge clipped');
              if(Math.abs(frame.width/frame.height-4/3)>0.03||Math.abs(frame.left-bounds.left)>2||
                Math.abs(bounds.right-frame.right)>2||Math.abs(frame.top-bounds.top)>2) failures.push('case photo frame');
              if(photo&&getComputedStyle(photo).objectFit!=='cover') failures.push('case photo does not fill card');
              if(!photo&&!wrap.querySelector('.cover-placeholder')) failures.push('case photo placeholder missing');
              if(meta.top<frame.bottom||meta.bottom>bounds.bottom+1) failures.push('case photo metadata overlap');
              for(const label of card.querySelectorAll('.case-category,.case-style')){
                if(label.textContent.trim().length<=4&&label.scrollWidth>label.clientWidth+1) failures.push('short case label is clipped');
              }
            }
            for(const card of document.querySelectorAll('.fabric-card')){
              const stage=card.querySelector('.fabric-stage').getBoundingClientRect();
              const frame=card.querySelector('.image-wrap').getBoundingClientRect();
              const body=card.querySelector('.body').getBoundingClientRect();
              const image=card.querySelector('.cover');
              if(Math.abs(stage.left-frame.left)>1||Math.abs(stage.right-frame.right)>1||body.top<frame.bottom)failures.push('swatch framing or label overlap');
              if(image){
                const photo=image.getBoundingClientRect();
                if(photo.height<90||Math.abs(photo.width-frame.width)>1||getComputedStyle(image).objectFit!=='cover')failures.push('fabric photo does not fill swatch frame');
                if(image.src.includes('fabric-demo-')&&card.querySelector('.fabric-image-label')?.textContent.trim()!=='布料示意')failures.push('fabric illustration label missing');
              }else if(!card.querySelector('.cover-placeholder'))failures.push('fabric photo placeholder is missing');
              for(const label of card.querySelectorAll('.fabric-status,.heading'))if(label.scrollWidth>label.clientWidth+1)failures.push('fabric label overflows');
            }
            const fabricFeature=document.querySelector('.fabric-feature');
            if(fabricFeature?.querySelector('img')?.src.includes('fabric-demo-')&&fabricFeature.querySelector('.fabric-detail-label')?.textContent.trim()!=='布料示意')failures.push('detail illustration label missing');
            const fabricCover=document.querySelector('.home-fabric-visual');
            if(fabricCover){
              const photo=fabricCover.querySelector('img');
              const label=fabricCover.querySelector('.home-fabric-label');
              if(!photo?.naturalWidth||!photo.src.endsWith('/fabric-swatches-v1.jpg')||label?.textContent.trim()!=='布料示意')failures.push('missing local fabric cover or illustration label');
            }
            const slogan=document.querySelector('.home-tagline');
            if(slogan&&slogan.getBoundingClientRect().height>parseFloat(getComputedStyle(slogan).lineHeight)+1)failures.push('slogan wraps');
            const hero=document.querySelector('.hero-swiper');
            if(hero&&!document.querySelector('.sheet-panel,.poster-dialog')){
              const bounds=hero.getBoundingClientRect();
              const points=[.25,.75,.92].flatMap(y=>[.15,.5,.9].map(x=>
                document.elementFromPoint(bounds.left+bounds.width*x,bounds.top+bounds.height*y)));
              if(points.some(point=>!hero.contains(point))) failures.push('an overlay blocks carousel touch input');
            }
            const primary=document.querySelector('.consultation-action'),phone=document.querySelector('.phone-action');
            if(primary&&phone){const a=primary.getBoundingClientRect(),b=phone.getBoundingClientRect();if(Math.abs(a.width-b.width)>1||Math.abs(a.height-b.height)>1||primary.scrollWidth>primary.clientWidth+1||phone.scrollWidth>phone.clientWidth+1)failures.push('home actions symmetry '+JSON.stringify({primary:{width:a.width,height:a.height,scroll:primary.scrollWidth,client:primary.clientWidth},phone:{width:b.width,height:b.height,scroll:phone.scrollWidth,client:phone.clientWidth}}));if(parseFloat(getComputedStyle(primary).borderRadius)<a.height/2)failures.push('pill shape');}
            const more=document.querySelector('.home-more');
            if(more){
              const rows=[...more.querySelectorAll('button')].map(button=>button.getBoundingClientRect());
              const [about, share]=rows;
              if(rows.length!==2||!document.querySelector('.home-service')) failures.push('missing home info entries');
              if(about&&share&&(Math.abs(about.width-share.width)>1||Math.abs(about.top-share.top)>1||
                share.left-about.right<7||rows.some(row=>row.height<44))) failures.push('home info entries spacing or size');
            }
            for(const card of document.querySelectorAll('.home-entry')){
              const copy=card.querySelector('.home-entry-copy').getBoundingClientRect();
              const arrow=card.querySelector('.home-entry-arrow').getBoundingClientRect();
              if(arrow.left-copy.right<3||Math.abs((arrow.top+arrow.bottom-copy.top-copy.bottom)/2)>1) failures.push('home card arrow alignment');
            }
            const home=document.querySelector('.home'),body=document.querySelector('.home-body');
            if(home&&body){const bounds=home.getBoundingClientRect(),bar=document.querySelector('.native-tabs');if(Math.abs(bounds.bottom-(innerHeight-82))>1||document.documentElement.scrollHeight>innerHeight+1)failures.push('home requires scrolling');if(body.scrollHeight>body.clientHeight+1)failures.push('home content clipped vertically');for(const child of body.children){const r=child.getBoundingClientRect();if(r.bottom>bounds.bottom+1||r.top<bounds.top||r.left<15||r.right>innerWidth-15)failures.push('home section outside viewport');}for(const entry of body.querySelectorAll('button')){const r=entry.getBoundingClientRect();if(r.width<44||r.height<44||r.bottom>bounds.bottom+1||entry.scrollWidth>entry.clientWidth+1)failures.push('home button inaccessible');}for(const text of body.querySelectorAll('.home-entry-heading,.home-entry-caption,.home-more-title')){if(text.scrollWidth>text.clientWidth+1)failures.push('home label overflow');}}
            if(slogan){const r=slogan.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(slogan);const t=range.getBoundingClientRect();if(r.left<16||innerWidth-r.right<15)failures.push('slogan side margins');if(t.width/r.width<.7||t.width>r.width)failures.push('slogan fit');}
            const options=[...document.querySelectorAll('.filter-option')];
            if(${JSON.stringify(name)}==='catalog-filter'&&options.length!==12)failures.push('missing type/style filter options');
            if(options.length&&(Math.abs(options[0].getBoundingClientRect().top-options[2].getBoundingClientRect().top)>1||options.some(x=>x.getBoundingClientRect().width>innerWidth/2)))failures.push('filter grid');
            const sheet=document.querySelector('.sheet-panel');
            if(sheet){
              const panel=sheet.getBoundingClientRect();
              const scroll=sheet.querySelector('.sheet-scroll');
              const content=sheet.querySelector('.sheet-content');
              const footer=sheet.querySelector('.sheet-footer,.sheet-safe').getBoundingClientRect();
              if(panel.bottom>innerHeight+1||panel.top<44) failures.push('sheet outside viewport');
              scroll.scrollTop=scroll.scrollHeight;
              const edge=scroll.getBoundingClientRect().bottom;
              if(content.getBoundingClientRect().bottom>edge+1||edge>footer.top+1||footer.bottom>panel.bottom+1)
                failures.push('sheet content or footer clipped');
              scroll.scrollTop=0;
            }
            if(sheet&&document.body.classList.contains('has-native-tabs')){
              const bar=document.querySelector('.native-tabs'), bounds=bar.getBoundingClientRect();
              const hit=document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2);
              if(!bounds.height||Math.abs(bounds.bottom-innerHeight)>1||!bar.contains(hit)||Math.abs(sheet.getBoundingClientRect().bottom-bounds.top)>1)failures.push('sheet moves or covers the native tab bar');
            }
            if(!sheet&&document.querySelector('.catalog-page')&&document.querySelector('.filter-option'))failures.push('inline category wall');
            const submit=document.querySelector('.submit-button');if(submit&&!sheet&&innerHeight>=667&&submit.getBoundingClientRect().bottom>innerHeight-82)failures.push('submit below first fold');
            const screen=document.querySelector('.screen-page');
            if(screen){const r=screen.getBoundingClientRect();if(Math.abs(r.bottom-(innerHeight-82))>1||r.top<90||screen.scrollHeight>screen.clientHeight+1||document.documentElement.scrollHeight>innerHeight+1)failures.push('screen page needs scrolling');for(const section of screen.children){if(section.matches('[data-component],.page-overlays'))continue;const b=section.getBoundingClientRect();if(b.bottom>r.bottom+1||b.top<r.top-1)failures.push('screen section clipped');}for(const control of screen.querySelectorAll('button,input:not([type="checkbox"]),.privacy-row')){if(control.closest('[data-component],.request-scroll,.consult-scroll'))continue;const b=control.getBoundingClientRect();if(b.height<44||b.width<44||b.bottom>r.bottom+1||b.left<15||b.right>innerWidth-15||control.scrollWidth>control.clientWidth+1)failures.push('screen control inaccessible');}}
            const form=document.querySelector('.consult-scroll');
            if(form){
              const area=form.getBoundingClientRect();
              if(submit&&area.bottom>document.querySelector('.consult-footer').getBoundingClientRect().top)
                failures.push('consult form covers the submit footer');
              if(['consult','consult-location'].includes(${JSON.stringify(name)})){
                const location=form.querySelector('.location-panel').getBoundingClientRect();
                const consent=document.querySelector('.privacy-row').getBoundingClientRect();
                const submitBounds=submit.getBoundingClientRect();
                if(location.bottom>area.bottom+1)
                  failures.push('location panel is clipped on the first screen');
                const tip=form.querySelector('.consult-tip')?.getBoundingClientRect();
                if(innerHeight>=800&&tip&&tip.bottom>area.bottom+1)
                  failures.push('consult tip is clipped on tall screen');
                if(consent.right>submitBounds.left||Math.abs(consent.top-submitBounds.top)>3)
                  failures.push('privacy agreement and submit must share a row');
                for(const button of screen.querySelectorAll('.consult-extras button,.submit-button')){
                  const bounds=button.getBoundingClientRect();
                  const target=document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
                  if(!button.contains(target)) failures.push('consultation action is covered');
                }
              }
              for(const control of form.querySelectorAll('button,input')){
                const initial=control.getBoundingClientRect();
                form.scrollTop+=initial.top-area.top;
                const bounds=control.getBoundingClientRect();
                if(bounds.top<area.top-1||bounds.bottom>area.bottom+1||bounds.width<44||bounds.height<44||
                   bounds.left<area.left-1||bounds.right>area.right+1||control.scrollWidth>control.clientWidth+1)
                  failures.push('consult field or action cannot be reached');
              }
              form.scrollTop=0;
            }
            const records=document.querySelector('.record-preview');if(records&&records.scrollHeight>records.clientHeight+1)failures.push('record preview clipped');
            return failures;
          })())`,
          returnByValue: true,
        })
        const failures = JSON.parse(checks.result.value)
        if (failures.length) {
          const diagnosis = await send('Runtime.evaluate', {
            expression: `JSON.stringify({fonts:[...document.querySelectorAll('.screen-title,.row-input,button')].slice(0,7).map(el=>({tag:el.tagName,class:el.className,font:getComputedStyle(el).fontFamily,style:getComputedStyle(el).fontStyle})),controls:[...document.querySelectorAll('.screen-page button,.screen-page input')].filter(el=>!el.closest('[data-component]')).map(el=>{const r=el.getBoundingClientRect();return {class:el.className,width:r.width,height:r.height,left:r.left,right:r.right,bottom:r.bottom,scroll:el.scrollWidth,client:el.clientWidth}})})`,
            returnByValue: true,
          })
          console.log(diagnosis.result.value)
        }
        const screenshot = await send('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: false,
        })
        fs.writeFileSync(
          path.join(output, name + '-' + width + '.png'),
          Buffer.from(screenshot.data, 'base64'),
        )
        if (failures.length) throw new Error(name + '-' + width + ': ' + failures.join(', '))
        if (name === 'detail-community') {
          await send('Runtime.evaluate', { expression: "document.querySelector('.detail-scroll').scrollTop+=document.querySelector('.community').getBoundingClientRect().top-document.querySelector('.detail-scroll').getBoundingClientRect().top" })
          const top = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false })
          fs.writeFileSync(path.join(output,name+'-'+width+'-comments.png'),Buffer.from(top.data,'base64'))
          await send('Runtime.evaluate', { expression: "document.querySelector('.detail-scroll').scrollTop=document.querySelector('.detail-scroll').scrollHeight" })
          const community = await send('Runtime.evaluate', {
            expression: `JSON.stringify((()=>{
              const root=document.querySelector('.detail-scroll').getBoundingClientRect();
              const input=document.querySelector('.comment-input').getBoundingClientRect();
              const button=document.querySelector('.send-comment');
              const submit=button.getBoundingClientRect();
              const privacy=document.querySelector('.compose-footer .community-note').getBoundingClientRect();
              const target=document.elementFromPoint(submit.x+submit.width/2,submit.y+submit.height/2);
              return {visible:input.top>=root.top&&submit.bottom<=root.bottom+1,
                target:submit.height>=44&&submit.width>=44&&privacy.right<submit.left&&button.contains(target)};
            })())`,
            returnByValue: true,
          })
          const result = JSON.parse(community.result.value)
          if (!result.visible || !result.target) throw new Error('Comment composer cannot be reached above the contact bar')
          const bottom = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false })
          fs.writeFileSync(path.join(output,name+'-'+width+'-bottom.png'),Buffer.from(bottom.data,'base64'))
        }
        if (name === 'detail-fabric-long') {
          const scrollCheck = await send('Runtime.evaluate', {
            expression: `JSON.stringify((()=>{const scroller=document.querySelector('.detail-scroll');scroller.scrollTop=scroller.scrollHeight;const end=document.querySelector('.detail-content .note').getBoundingClientRect(),area=scroller.getBoundingClientRect();return {moved:scroller.scrollTop>0,lastNoteVisible:end.bottom<=area.bottom+1&&end.top>=area.top}})())`,
            returnByValue: true,
          })
          const scrolling = JSON.parse(scrollCheck.result.value)
          if (!scrolling.moved || !scrolling.lastNoteVisible)
            throw new Error('Fabric details cannot reach the final care note')
          const bottom = await send('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: false,
          })
          fs.writeFileSync(
            path.join(output, name + '-' + width + '-bottom.png'),
            Buffer.from(bottom.data, 'base64'),
          )
        }
        if (width === 375 && ['index', 'consult'].includes(name)) {
          await send('Runtime.evaluate', {
            expression: 'window.scrollTo(0,document.body.scrollHeight)',
          })
          await new Promise((r) => setTimeout(r, 80))
          const bottom = await send('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: false,
          })
          fs.writeFileSync(
            path.join(output, name + '-' + width + '-bottom.png'),
            Buffer.from(bottom.data, 'base64'),
          )
        }
        console.log(name + ' ' + width + 'px: no overflow, all images loaded.')
      }
    }
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    })
    await send('Page.navigate', { url: pathToFileURL(path.join(output, 'consult-390.html')).href })
    await new Promise((resolve) => setTimeout(resolve, 350))
    await send('DOM.enable')
    await send('CSS.enable')
    const documentNode = await send('DOM.getDocument')
    const titleNode = await send('DOM.querySelector', {
      nodeId: documentNode.root.nodeId,
      selector: '.screen-title',
    })
    const fontUsage = await send('CSS.getPlatformFontsForNode', { nodeId: titleNode.nodeId })
    console.log(
      'Rendered title fonts: ' + fontUsage.fonts.map((font) => font.familyName).join(', '),
    )
    await send('Runtime.evaluate', {
      expression: "document.querySelector('.submit-button').classList.add('press-feedback')",
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const pressed = await send('Runtime.evaluate', {
      expression:
        "JSON.stringify({opacity:getComputedStyle(document.querySelector('.submit-button')).opacity,transform:getComputedStyle(document.querySelector('.submit-button')).transform})",
      returnByValue: true,
    })
    const pressStyle = JSON.parse(pressed.result.value)
    if (Number(pressStyle.opacity) >= 1 || pressStyle.transform === 'none')
      throw new Error('Missing button press feedback')
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    await send('Page.navigate', {
      url: pathToFileURL(path.join(output, 'consult-privacy-390.html')).href,
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    const reduced = await send('Runtime.evaluate', {
      expression:
        "JSON.stringify({animations:document.getAnimations().length,panel:getComputedStyle(document.querySelector('.sheet-panel')).animationName})",
      returnByValue: true,
    })
    const reducedStyle = JSON.parse(reduced.result.value)
    if (reducedStyle.animations || reducedStyle.panel !== 'none')
      throw new Error('Reduced-motion preference ignored')
    console.log('PASS: button press feedback and reduced-motion preference.')
  } finally {
    await send('Browser.close').catch(() => {})
    socket.close()
  }
})().catch((e) => {
  if (browser.exitCode === null && !browser.killed) browser.kill()
  console.error(e.message)
  process.exitCode = 1
})
