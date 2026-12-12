import { LoaderCircleIcon } from "@src/icons/index.js";

// Preserve the complete artwork, including animated GIFs and landscape covers.
export function TempleImage({ imageUrl, characterName }) {
  const placeholder = (
    <div className="tc-placeholder" role="status">
      <LoaderCircleIcon className="tg-spin h-7 w-7" />
      正在加载封面
    </div>
  );
  const art = <div className="tc-art">{placeholder}</div>;
  const image = <img alt={characterName || "圣殿封面"} className="tc-image" />;
  function unavailable() {
    placeholder.replaceChildren(<span aria-hidden="true">✦</span>, "暂无封面");
  }
  if (!imageUrl) {
    unavailable();
    return art;
  }
  image.onload = () => {
    if (!image.naturalWidth) return unavailable();
    art.dataset.layout = image.naturalWidth > image.naturalHeight ? "wide" : "portrait";
    const backdrop = <img src={imageUrl} alt="" className="tc-backdrop" aria-hidden="true" />;
    art.replaceChildren(backdrop, image);
  };
  image.onerror = unavailable;
  image.src = imageUrl;
  return art;
}
