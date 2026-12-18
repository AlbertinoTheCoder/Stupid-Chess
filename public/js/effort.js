// Independent preferences for solo, White and Black, per Codex model.
export function effortPicker(anchor, slot, onChange = () => {}) {
  const row = document.createElement('label');
  row.className = 'effort-row';
  row.textContent = 'Reasoning effort';
  const select = document.createElement('select');
  select.id = slot + '-effort';
  row.append(select);
  row.hidden = true;
  anchor.after(row);
  return model => {
    row.hidden = !model?.efforts?.length;
    if (row.hidden) return '';
    const key = 'sc-effort-' + slot + '-' + model.id;
    const labels = { xhigh: 'Extra high', max: 'Max' };
    select.replaceChildren(new Option('Model default', ''), ...model.efforts.map(value =>
      new Option(labels[value] || value[0].toUpperCase()+value.slice(1),value)));
    const saved = localStorage.getItem(key);
    select.value = model.efforts.includes(saved) ? saved : '';
    select.onchange = () => {
      localStorage.setItem(key,select.value);
      onChange(select.value);
    };
    return select.value;
  };
}
