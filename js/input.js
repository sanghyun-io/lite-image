// 파일 선택·드롭·붙여넣기 -> File[] 로 모아 onFiles 에 넘긴다.
const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif|tiff?)$/i;

export function isImageFile(f) {
  return (f.type && f.type.startsWith('image/')) || (!f.type && IMAGE_EXT.test(f.name));
}

export function bindInput({ fileInput, pickButtons, dropTargets, onFiles }) {
  for (const b of pickButtons) b.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files.length) onFiles([...fileInput.files]);
    fileInput.value = '';
  });

  let depth = 0;
  const setDrag = (on) => {
    for (const t of dropTargets) t.classList.toggle('dragging', on);
  };
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    setDrag(true);
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) setDrag(false);
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    setDrag(false);
    if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]);
  });

  window.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    const stamp = Date.now();
    onFiles(
      files.map((f, i) =>
        f.name && f.name !== 'image.png' ? f : new File([f], `clipboard-${stamp}-${i + 1}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type }),
      ),
    );
  });
}
