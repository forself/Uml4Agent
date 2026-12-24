// In a source checkout the studio reads the original JSON. The browser build
// provides this same interface with the definitions and samples already present.
export const serverEnabled = true;

export async function readAsset(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
    return response.text();
}
