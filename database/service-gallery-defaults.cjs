const defaults=[
  ['haircut','Saç kesimi'], ['beard','Sakal bakımı'], ['hair-care','Saç bakımı'],
  ['skin-care','Cilt bakımı'], ['packages','Kombin hizmetler'], ['other','Diğer']
];

async function ensureGalleryCategories(conn) {
  const values=defaults.map(()=>'(?,?)').join(',');
  // The old category IDs remain as retired rows after removal, so seeding cannot reopen them.
  await conn.query(`INSERT INTO service_gallery_categories (id,label) VALUES ${values}
    ON DUPLICATE KEY UPDATE id=service_gallery_categories.id`,defaults.flat());
  const [missing]=await conn.query(`SELECT p.category FROM service_gallery_photos p
    LEFT JOIN service_gallery_categories c ON c.id=p.category AND c.active=1 WHERE c.id IS NULL LIMIT 1`);
  if(missing)throw Error('Galeri fotoğrafının etkin kategorisi bulunamadı: '+missing.category);
}

module.exports={ensureGalleryCategories};
