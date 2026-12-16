/**
 * Settings › About: privacy, licence, source code and credits. Gutter uses
 * an AGPL-3.0 model (Ultralytics YOLOv8), so anyone using it must be able to
 * get its source code: that's the link here.
 */
import { STANDALONE } from '../local/mode'

export const SOURCE_URL = 'https://github.com/rafyveneracion-prog/gutter'

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noreferrer">
    {text}
  </a>
)

export default function About() {
  return (
    <section className="settings-group">
      <h2>About Gutter</h2>
      <div className="setting">
        <div className="label">
          <div>Your comics stay yours</div>
          {STANDALONE ? (
            <div>
              Everything you import, and everything you do in Gutter (progress, bookmarks, bubble fixes), is kept on this device only. There are
              no accounts, ads or tracking, and nothing is uploaded. Gutter only downloads itself and, once, its bubble AI.
            </div>
          ) : (
            <div>Everything is kept on your PC and the devices you read on. Nothing is uploaded anywhere.</div>
          )}
          <div>Gutter doesn’t come with comics or links to them: you read the comic files you already have.</div>
        </div>
      </div>
      <div className="setting">
        <div className="label">
          <div>Free and open source</div>
          <div>
            Gutter is free software under the {link('https://www.gnu.org/licenses/agpl-3.0.html', 'GNU AGPL-3.0')} licence: you may use, share
            and change it, as long as what you share stays open under the same licence. It comes with no warranty.
          </div>
          <div className="about-links">
            <a className="btn" href={SOURCE_URL} target="_blank" rel="noreferrer">
              Source code
            </a>
            <a className="btn" href={`${SOURCE_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
              Licence
            </a>
          </div>
        </div>
      </div>
      <div className="setting">
        <div className="label">
          <div>Credits</div>
          <ul className="credits">
            <li>
              Bubble AI: {link('https://huggingface.co/ogkalu/comic-speech-bubble-detector-yolov8m', 'comic speech bubble detector')} by ogkalu,
              built on {link('https://github.com/ultralytics/ultralytics', 'Ultralytics YOLOv8')} (AGPL-3.0)
            </li>
            {STANDALONE ? (
              <>
                <li>{link('https://onnxruntime.ai', 'ONNX Runtime Web')} by Microsoft (MIT)</li>
                <li>
                  {link('https://github.com/YuJianrong/node-unrar.js', 'node-unrar-js')} (MIT), using UnRAR by Alexander Roshal, for CBR files
                </li>
                <li>{link('https://gildas-lormeau.github.io/zip.js/', 'zip.js')} by Gildas Lormeau (BSD-3-Clause), for CBZ files</li>
              </>
            ) : (
              <li>FastAPI, SQLModel, Pillow and PyTorch (MIT / BSD / HPND licences), and 7-Zip for CBR files</li>
            )}
            <li>React and React Router (MIT)</li>
          </ul>
        </div>
      </div>
    </section>
  )
}
