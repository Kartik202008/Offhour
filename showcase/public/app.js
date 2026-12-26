const CATALOG = [
  {
    slug: 'classic-white-oxford-shirt',
    code: 'OH — 01',
    name: 'Classic White Oxford Shirt',
    category: 'mens',
    categoryLabel: 'Menswear',
    color: 'White',
    swatch: '#F4F2EC',
    sizes: ['S', 'M', 'L'],
    cutoutSrc: './images/cutouts/oxford-shirt.png',
    editorialSrc: './images/editorial/oxford-shirt.png',
    alt: 'Classic White Oxford Shirt hanging on a dark walnut hanger',
    description: 'A crisp, premium cotton oxford shirt for everyday wear.',
    silhouetteNote: 'Relaxed architectural shoulder with crisp box-pleat back',
    materialNote: '100% long-staple combed organic cotton Oxford weave, 175 gsm',
    originNote: 'Cut and single-needle finished in small batches',
    careNote: 'Cold gentle wash, hang damp on a broad wooden hanger, warm iron',
    isShoes: false,
  },
  {
    slug: 'navy-chino-trousers',
    code: 'OH — 02',
    name: 'Navy Chino Trousers',
    category: 'mens',
    categoryLabel: 'Menswear',
    color: 'Navy',
    swatch: '#1C2638',
    sizes: ['30', '32', '34'],
    cutoutSrc: './images/cutouts/navy-trousers.png',
    editorialSrc: './images/editorial/navy-trousers.png',
    alt: 'Navy Chino Trousers folded cleanly over a walnut trouser bar hanger',
    description: 'Tailored navy chino trousers with a clean finish.',
    silhouetteNote: 'Mid-rise tailored straight leg with clean break at the ankle',
    materialNote: 'Heavyweight brushed cotton cavalry twill, deep midnight dye',
    originNote: 'Pressed leg crease with natural corozo nut buttons',
    careNote: 'Dry clean recommended or cold inside-out wash, steam vertically',
    isShoes: false,
  },
  {
    slug: 'floral-summer-dress',
    code: 'OH — 03',
    name: 'Floral Summer Dress',
    category: 'womens',
    categoryLabel: 'Womenswear',
    color: 'Floral',
    swatch: '#8A8374',
    sizes: ['S', 'M', 'L'],
    cutoutSrc: './images/cutouts/floral-dress.png',
    editorialSrc: './images/editorial/floral-dress.png',
    alt: 'Floral Summer Dress in muted botanical silk-linen hanging on walnut hanger',
    description: 'Breathable floral print summer dress.',
    silhouetteNote: 'Elongated column bodice falling into a softly moving midi hem',
    materialNote: 'Fluid mulberry silk and European flax linen blend, botanical ink print',
    originNote: 'Bias-cut drape with French-seamed interior finish',
    careNote: 'Gentle dry clean only; steam lightly from reverse to preserve drape',
    isShoes: false,
  },
  {
    slug: 'silk-scarf-ivory',
    code: 'OH — 04',
    name: 'Ivory Silk Scarf',
    category: 'accessories',
    categoryLabel: 'Objects & Silk',
    color: 'Ivory',
    swatch: '#EAE3D2',
    sizes: ['OS'],
    cutoutSrc: './images/cutouts/silk-scarf.png',
    editorialSrc: './images/editorial/silk-scarf.png',
    alt: 'Ivory Silk Scarf with hairline taupe border draped over a walnut bar hanger',
    description: 'Lightweight ivory silk scarf with a subtle border.',
    silhouetteNote: 'Generous square drape suited for neck, shoulder, or coat layering',
    materialNote: '18-momme Grade-6A mulberry silk twill with hand-rolled hem',
    originNote: 'Woven with a quiet hairline espresso border for architectural framing',
    careNote: 'Hand wash cool with silk detergent or dry clean; store flat or draped',
    isShoes: false,
  },
  {
    slug: 'black-leather-loafers',
    code: 'OH — 05',
    name: 'Black Leather Loafers',
    category: 'shoes',
    categoryLabel: 'Footwear',
    color: 'Black',
    swatch: '#181615',
    sizes: ['7', '8', '9'],
    cutoutSrc: './images/cutouts/black-loafers.png',
    editorialSrc: './images/editorial/black-loafers.png',
    alt: 'Black Leather Loafers in smooth calfskin presented on honed travertine',
    description: 'Handcrafted black leather loafers for formal occasions.',
    silhouetteNote: 'Balanced almond toe with pared-back penny strap profile',
    materialNote: 'Full-grain aniline black calfskin upper with leather-lined interior',
    originNote: 'Blake-stitched low stacked leather sole with hand-apron seam',
    careNote: 'Rest on cedar shoe trees; brush gently and condition with neutral cream',
    isShoes: true,
  },
];

let activeSlug = CATALOG[0].slug;
let activeFilter = 'all';
let drawerProduct = null;
let drawerMode = 'editorial';

const railStage = document.getElementById('rail-stage');
const productGrid = document.getElementById('product-grid');
const spotlightCode = document.getElementById('spotlight-code');
const spotlightName = document.getElementById('spotlight-name');
const spotlightNote = document.getElementById('spotlight-note');
const spotlightPrice = document.getElementById('spotlight-price');
const inspectActiveBtn = document.getElementById('inspect-active-btn');

const drawerBackdrop = document.getElementById('drawer-backdrop');
const drawer = document.getElementById('product-drawer');
const drawerClose = document.getElementById('drawer-close');
const drawerEyebrow = document.getElementById('drawer-eyebrow');
const drawerFrame = document.getElementById('drawer-frame');
const drawerImg = document.getElementById('drawer-img');
const drawerTitle = document.getElementById('drawer-title');
const drawerDesc = document.getElementById('drawer-desc');
const drawerColor = document.getElementById('drawer-color');
const drawerSizes = document.getElementById('drawer-sizes');
const drawerMaterial = document.getElementById('drawer-material');
const drawerOrigin = document.getElementById('drawer-origin');
const drawerCare = document.getElementById('drawer-care');
const toggleEditorial = document.getElementById('toggle-editorial');
const toggleCutout = document.getElementById('toggle-cutout');

const sizeModal = document.getElementById('size-modal');
const sizeModalTitle = document.getElementById('size-modal-title');
const sizeTableWrap = document.getElementById('size-table-wrap');
const openSizeGuide = document.getElementById('open-size-guide');
const closeSizeGuide = document.getElementById('close-size-guide');

function renderSpotlight() {
  const item = CATALOG.find((p) => p.slug === activeSlug) ?? CATALOG[0];
  spotlightCode.textContent = `${item.code} · ${item.categoryLabel.toUpperCase()}`;
  spotlightName.textContent = item.name;
  spotlightNote.textContent = item.silhouetteNote;
  spotlightPrice.textContent = `${item.color} · Archive 01`;
}

function renderRail() {
  railStage.innerHTML = '';
  for (const item of CATALOG) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rail-item${item.slug === activeSlug ? ' is-active' : ''}${item.isShoes ? ' is-shoes-item' : ''}`;
    btn.setAttribute('aria-label', `${item.name} — click to inspect`);
    btn.innerHTML = `
      <span class="rail-hook-line" aria-hidden="true"></span>
      <span class="rail-garment-wrap${item.isShoes ? ' is-shoes' : ''}">
        <img class="rail-garment-img" src="${item.cutoutSrc}" alt="${item.alt}" />
      </span>
    `;
    btn.addEventListener('mouseenter', () => {
      activeSlug = item.slug;
      document.querySelectorAll('.rail-item').forEach((el, idx) => {
        el.classList.toggle('is-active', CATALOG[idx].slug === activeSlug);
      });
      renderSpotlight();
    });
    btn.addEventListener('click', () => {
      activeSlug = item.slug;
      renderRail();
      openDrawer(item);
    });
    railStage.appendChild(btn);
  }
  renderSpotlight();
}

function renderGrid() {
  const filtered =
    activeFilter === 'all' ? CATALOG : CATALOG.filter((p) => p.category === activeFilter);
  productGrid.innerHTML = '';
  for (const item of filtered) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.innerHTML = `
      <div class="card-frame">
        <img class="card-img" src="${item.editorialSrc}" alt="${item.alt}" loading="lazy" />
      </div>
      <div class="card-meta">
        <span class="card-cat">${item.categoryLabel}</span>
        <span class="card-cat tabular-nums">${item.code}</span>
      </div>
      <h3 class="card-name">${item.name}</h3>
    `;
    card.addEventListener('click', () => openDrawer(item));
    productGrid.appendChild(card);
  }
}

function updateDrawerImage() {
  if (!drawerProduct) return;
  const isCutout = drawerMode === 'cutout';
  drawerFrame.classList.toggle('is-cutout', isCutout);
  drawerImg.src = isCutout ? drawerProduct.cutoutSrc : drawerProduct.editorialSrc;
  drawerImg.alt = drawerProduct.alt;
  toggleEditorial.classList.toggle('active', !isCutout);
  toggleCutout.classList.toggle('active', isCutout);
}

function openDrawer(item) {
  drawerProduct = item;
  drawerMode = 'editorial';
  drawerEyebrow.textContent = `${item.code} · ${item.categoryLabel}`;
  drawerTitle.textContent = item.name;
  drawerDesc.textContent = item.description;
  drawerColor.innerHTML = `<span class="swatch-dot" style="background:${item.swatch}"></span><span>${item.color}</span>`;
  drawerSizes.innerHTML = '';
  item.sizes.forEach((sz, idx) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `size-pill${idx === 0 ? ' active' : ''}`;
    pill.textContent = sz;
    pill.addEventListener('click', () => {
      drawerSizes.querySelectorAll('.size-pill').forEach((b) => b.classList.remove('active'));
      pill.classList.add('active');
    });
    drawerSizes.appendChild(pill);
  });
  drawerMaterial.textContent = item.materialNote;
  drawerOrigin.textContent = item.originNote;
  drawerCare.textContent = item.careNote;
  updateDrawerImage();

  drawerBackdrop.hidden = false;
  drawer.hidden = false;
  document.body.style.overflow = 'hidden';
  drawerClose.focus();
}

function closeDrawer() {
  drawerBackdrop.hidden = true;
  drawer.hidden = true;
  document.body.style.overflow = '';
}

function openSizeModal() {
  const isShoes = Boolean(drawerProduct?.isShoes);
  sizeModalTitle.textContent = isShoes ? 'Footwear Size Guide' : 'Apparel Size Guide';
  sizeTableWrap.innerHTML = isShoes
    ? `<table class="size-table">
        <thead><tr><th>UK / IND</th><th>EU</th><th>US</th><th>Foot Length (cm)</th></tr></thead>
        <tbody>
          <tr><td>6</td><td>40</td><td>7</td><td>25.0</td></tr>
          <tr><td>7</td><td>41</td><td>8</td><td>25.8</td></tr>
          <tr><td>8</td><td>42</td><td>9</td><td>26.6</td></tr>
          <tr><td>9</td><td>43</td><td>10</td><td>27.5</td></tr>
          <tr><td>10</td><td>44</td><td>11</td><td>28.3</td></tr>
        </tbody>
      </table>`
    : `<table class="size-table">
        <thead><tr><th>Size</th><th>Chest (in)</th><th>Waist (in)</th><th>Length (in)</th></tr></thead>
        <tbody>
          <tr><td>XS</td><td>34–36</td><td>28–29</td><td>27.5</td></tr>
          <tr><td>S</td><td>36–38</td><td>30–31</td><td>28.5</td></tr>
          <tr><td>M</td><td>38–40</td><td>32–33</td><td>29.5</td></tr>
          <tr><td>L</td><td>40–42</td><td>34–36</td><td>30.5</td></tr>
          <tr><td>XL</td><td>42–44</td><td>37–39</td><td>31.0</td></tr>
        </tbody>
      </table>`;
  sizeModal.hidden = false;
  closeSizeGuide.focus();
}

document.querySelectorAll('.filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter || 'all';
    document.querySelectorAll('.filter-btn').forEach((b) => {
      const selected = b === btn;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-selected', String(selected));
    });
    renderGrid();
  });
});

inspectActiveBtn.addEventListener('click', () => {
  const item = CATALOG.find((p) => p.slug === activeSlug) ?? CATALOG[0];
  openDrawer(item);
});
drawerClose.addEventListener('click', closeDrawer);
drawerBackdrop.addEventListener('click', closeDrawer);
toggleEditorial.addEventListener('click', () => {
  drawerMode = 'editorial';
  updateDrawerImage();
});
toggleCutout.addEventListener('click', () => {
  drawerMode = 'cutout';
  updateDrawerImage();
});
openSizeGuide.addEventListener('click', openSizeModal);
closeSizeGuide.addEventListener('click', () => {
  sizeModal.hidden = true;
});
sizeModal.addEventListener('click', (e) => {
  if (e.target === sizeModal) sizeModal.hidden = true;
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!sizeModal.hidden) sizeModal.hidden = true;
    else if (!drawer.hidden) closeDrawer();
  }
});

document.getElementById('year').textContent = String(new Date().getFullYear());
renderRail();
renderGrid();
