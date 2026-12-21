const whatsappNumber = '5598985414064';
let products = [];
const categories = ['Todos','UTILIDADE DOMÉSTICA','Cama/mesa e banho','Festas','Decoração','Perfume para ambientes.'];
const filters = document.querySelector('.filters');
const grid = document.querySelector('.catalog .grid');
const count = document.querySelector('.count');
const search = document.querySelector('#search');
const dialog = document.querySelector('#product-dialog');
const order = document.querySelector('#product-dialog .order');
const productActions = document.querySelector('.product-actions');
const addToCartButton = document.querySelector('.add-to-cart');
const cartDialog = document.querySelector('#cart-dialog');
const cartButton = document.querySelector('.cart-toggle');
const cartItems = document.querySelector('.cart-items');
const cartForm = document.querySelector('.cart-order');
const checkoutCart = document.querySelector('.checkout-cart');
const paymentButton = document.querySelector('.payment-btn');
const paymentFeedback = document.querySelector('.payment-feedback');
const directPaymentButton = document.querySelector('.direct-payment-btn');
const directPaymentFeedback = document.querySelector('.direct-payment-feedback');
const postPaymentActions = document.querySelector('.post-payment-actions');
const postPaymentWhatsAppButton = postPaymentActions.querySelector('button');
const confirmLocationButton = postPaymentActions.querySelector('.confirm-location');
const cartStorageKey = 'casas-angra-cart';
const maxQuantity = 999;
const currency = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const escapeHtml = value => String(value).replace(/[&<>'"]/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;',"\"":'&quot;'}[character]));
const imageSrc = image => { const value=String(image||''); if(/^uploaded:[a-z0-9-]+$/i.test(value))return `/api/images/${encodeURIComponent(value.slice(9))}?v=${Date.now()}`; if(/^https:\/\//i.test(value)){ try { const url=new URL(value); return url.protocol==='https:' ? url.href : '/img/marca.png'; } catch { return '/img/marca.png'; } } return /^[a-z0-9-]+$/i.test(value) ? `/img/${value}.webp` : '/img/marca.png'; };

let category = 'Todos';
let selected;
let opener;
let directPurchase = false;
let feedbackTimer;
let cart = readCart();

for(const name of categories){
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'filter'; button.textContent = name;
  button.addEventListener('click',()=>{category=name;render();});
  filters.append(button);
}
function render(){
  const terms = normalize(search.value).split(/\s+/).filter(Boolean);
  const visible = products.filter(product=>{
    const content=normalize([product.name,product.category,product.description].join(' '));
    return (category==='Todos'||normalize(category)===normalize(product.category)) && (terms.length>0||product.category!=='Natal') && terms.every(term=>content.includes(term));
  });
  for(const button of filters.children) button.setAttribute('aria-pressed',String(button.textContent===category));
  count.textContent = `${visible.length} ${visible.length===1?'item':'itens'} · Catálogo`;
  grid.replaceChildren();
  if(!visible.length){
    const empty=document.createElement('div'); empty.className='empty';
    empty.innerHTML='<p>Nenhum item encontrado. Tente outro termo ou veja todas as categorias.</p><button class="btn" type="button">Limpar pesquisa</button>';
    empty.querySelector('button').addEventListener('click',()=>{search.value='';category='Todos';render();search.focus();});
    grid.append(empty); return;
  }
  visible.forEach((product,index)=>grid.append(createProductCard(product,index)));
}
function createProductCard(product,index){
  const card=document.createElement('article'); card.className='card'; card.style.animationDelay=`${Math.min(index,5)*42}ms`;
  card.innerHTML=`<button class="product-link" type="button" aria-haspopup="dialog"><span class="product-img"><img loading="lazy" src="${escapeHtml(imageSrc(product.image))}" alt="${escapeHtml(product.name)}"></span><span class="details"><span class="product-name">${escapeHtml(product.name)}</span><strong class="product-price">${currency.format(product.price)}</strong></span></button>`;
  const button=card.querySelector('button');
  button.addEventListener('click',()=>{
    selected=product; opener=button; order.reset(); order.hidden=true; productActions.hidden=false; directPurchase=false;
    document.querySelector('#order-image').src=imageSrc(product.image);
    document.querySelector('#order-image').alt=product.name;
    document.querySelector('#order-title').textContent=product.name;
    document.querySelector('#order-price').textContent=currency.format(product.price);
    document.querySelector('#order-desc').textContent=product.description;
    order.elements.nome.setCustomValidity('');
    dialog.showModal(); document.querySelector('#order-title').focus();
  });
  return card;
}
search.addEventListener('input',()=>{category='Todos';render();if(search.value.trim())document.querySelector('#catalogo').scrollIntoView({behavior:'smooth'});});
document.querySelector('.search').addEventListener('submit',event=>{event.preventDefault();document.querySelector('#catalogo').scrollIntoView({behavior:'smooth'});});
function openProductOrder(){directPurchase=true;productActions.hidden=true;order.hidden=false;order.elements.nome.focus();}
document.querySelector('.buy-now').addEventListener('click',()=>openProductOrder());
document.querySelector('.whatsapp-product').addEventListener('click',()=>{
  directPurchase=false;
  productActions.hidden=true;
  order.hidden=false;
  order.elements.nome.focus();
});
addToCartButton.addEventListener('click',()=>{
  if(!selected)return;
  setQuantity(selected.id,(cart.get(selected.id)||0)+1);
  dialog.close();
  cartButton.querySelector('.cart-count').textContent=[...cart.values()].reduce((total,value)=>total+value,0);
});
document.querySelector('#product-dialog .close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const box=dialog.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();});
dialog.addEventListener('close',()=>opener?.focus());
order.elements.nome.addEventListener('input',()=>order.elements.nome.setCustomValidity(''));
order.addEventListener('submit',event=>{event.preventDefault();const name=order.elements.nome.value.trim();if(!name){order.elements.nome.setCustomValidity('Informe seu nome.');order.elements.nome.reportValidity();return;}const address=getDeliveryAddress(order);if(!address)return;const addressLines=[`Entrega: ${address.street}, ${address.number}${address.complement?', '+address.complement:''}`,`${address.neighborhood} · ${address.city} - ${address.state}`,`CEP: ${address.cep}${address.reference?` · Referência: ${address.reference}`:''}`];const message=[`Olá, Casas Angra! Meu nome é ${name}${directPurchase?'. Quero fazer este pedido pelo site:':'. Vi este item no catálogo do site:'}`,'',`Produto: ${selected.name} (${selected.id})`,`Quantidade: ${order.elements.quantidade.value}`,...addressLines,'','Podem confirmar o valor, a disponibilidade e as opções de pagamento?'].join('\n');openWhatsApp(message);dialog.close();});
function openWhatsApp(message){window.location.assign(`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`);}
function savePendingPayment(orderId,name,address,items){try{localStorage.setItem('casas-angra-pending-payment',JSON.stringify({orderId,name,address,items}));}catch{}}
function pendingPaymentMessage(paymentState){
  try{
    const pending=JSON.parse(localStorage.getItem('casas-angra-pending-payment')||'null');
    if(!pending)return 'Olá, Casas Angra! Acabei de realizar um pagamento pelo site. Podem confirmar meu pedido?';
    const lines=(pending.items||[]).map(item=>`${item.quantity}× ${item.title} (${item.id})`);
    const address=pending.address||{};
    const addressLines=[`Entrega: ${address.street||''}, ${address.number||''}${address.complement?', '+address.complement:''}`,`${address.neighborhood||''} · ${address.city||''} - ${address.state||''}`,`CEP: ${address.cep||''}${address.reference?` · Referência: ${address.reference}`:''}`];
    return [`Olá, Casas Angra! Meu nome é ${pending.name||''}. Realizei o pagamento pelo site e quero confirmar meu pedido (${paymentState}).`,'',...lines,'',...addressLines,'',`Pedido: ${pending.orderId}`].join('\n');
  }catch{return 'Olá, Casas Angra! Acabei de realizar um pagamento pelo site. Podem confirmar meu pedido?';}
}
postPaymentWhatsAppButton.addEventListener('click',()=>openWhatsApp(pendingPaymentMessage(new URLSearchParams(location.search).get('payment')||'success')));
confirmLocationButton.addEventListener('click',()=>{
  try{
    const pending=JSON.parse(localStorage.getItem('casas-angra-pending-payment')||'null');
    const address=pending?.address||{};
    const addressLines=[`Rua: ${address.street||''}, nº ${address.number||''}`,`${address.neighborhood||''} · ${address.city||''} - ${address.state||''}`,`CEP: ${address.cep||''}${address.complement?` · ${address.complement}`:''}${address.reference?` · Referência: ${address.reference}`:''}`];
    openWhatsApp(['Olá, Casas Angra! Já realizei o pagamento e quero confirmar o local de entrega:','',...addressLines,'','O endereço está correto para a entrega?'].join('\n'));
  }catch{openWhatsApp('Olá, Casas Angra! Já realizei o pagamento e quero confirmar o local de entrega.');}
});
function readCart(){try{const saved=JSON.parse(localStorage.getItem(cartStorageKey))||{};return new Map(products.filter(({id})=>Number.isInteger(saved[id])&&saved[id]>0&&saved[id]<=maxQuantity).map(({id})=>[id,saved[id]]));}catch{return new Map();}}
function setQuantity(id,quantity){if(quantity>maxQuantity)return false;if(quantity>0)cart.set(id,quantity);else cart.delete(id);try{localStorage.setItem(cartStorageKey,JSON.stringify(Object.fromEntries(cart)));}catch{}renderCart();return true;}
function renderCart(){const quantity=[...cart.values()].reduce((total,value)=>total+value,0);cartButton.querySelector('.cart-count').textContent=quantity;cartItems.replaceChildren();let subtotalCents=0;for(const product of products){const units=cart.get(product.id);if(!units)continue;const lineCents=Math.round(product.price*100)*units;subtotalCents+=lineCents;const item=document.createElement('li');item.dataset.product=product.id;item.innerHTML=`<img src="${escapeHtml(imageSrc(product.image))}" alt=""><div><strong>${escapeHtml(product.name)}</strong><div>${currency.format(lineCents/100)}</div><div class="cart-controls"><button type="button" data-change="-1" aria-label="Diminuir quantidade de ${escapeHtml(product.name)}" ${units===1?'disabled':''}>−</button><span aria-label="Quantidade">${units}</span><button type="button" data-change="1" aria-label="Aumentar quantidade de ${escapeHtml(product.name)}" ${units===maxQuantity?'disabled':''}>+</button><button type="button" data-change="remove" aria-label="Remover ${escapeHtml(product.name)}">Remover</button></div></div>`;cartItems.append(item);}cartDialog.querySelector('.cart-total').textContent=currency.format(subtotalCents/100);cartDialog.querySelector('.empty-cart').hidden=quantity>0;for(const selector of ['.cart-summary','.cart-note'])cartDialog.querySelector(selector).hidden=!quantity;if(!quantity)cartForm.hidden=true;checkoutCart.hidden=!quantity||!cartForm.hidden;}
cartItems.addEventListener('click',event=>{const button=event.target.closest('[data-change]');if(!button)return;const id=button.closest('li').dataset.product;const change=button.dataset.change;setQuantity(id,change==='remove'?0:cart.get(id)+Number(change));const replacement=cartItems.querySelector(`[data-product="${id}"] [data-change="${change}"]:enabled`);(replacement||cartItems.querySelector('button:enabled')||cartDialog.querySelector('.keep-shopping')).focus();});
cartButton.addEventListener('click',()=>{cartForm.hidden=true;renderCart();cartDialog.showModal();cartDialog.querySelector('h2').focus();});
for(const selector of ['.close','.keep-shopping'])cartDialog.querySelector(selector).addEventListener('click',()=>cartDialog.close());
checkoutCart.addEventListener('click',()=>{checkoutCart.hidden=true;cartForm.hidden=false;cartForm.elements.nome.focus();});
function getDeliveryAddress(form){const fields=['whatsapp','cep','rua','numero','bairro','cidade','estado'];for(const name of fields){const field=form.elements[name];if(!field.value.trim()){field.setCustomValidity(name==='whatsapp'?'Informe seu número de WhatsApp.':'Preencha este campo para a entrega.');field.reportValidity();return null;}field.setCustomValidity('');}const whatsapp=form.elements.whatsapp.value.trim();const cep=form.elements.cep.value.trim();const state=form.elements.estado.value.trim().toUpperCase();if(!/^\d{10,11}$/.test(whatsapp.replace(/\D/g,''))){form.elements.whatsapp.setCustomValidity('Informe um WhatsApp válido com DDD.');form.elements.whatsapp.reportValidity();return null;}if(!/^\d{5}-?\d{3}$/.test(cep)){form.elements.cep.setCustomValidity('Informe um CEP válido.');form.elements.cep.reportValidity();return null;}if(!/^[A-Z]{2}$/.test(state)){form.elements.estado.setCustomValidity('Informe a sigla do estado, como MA.');form.elements.estado.reportValidity();return null;}return {whatsapp:whatsapp.replace(/\D/g,''),cep,street:form.elements.rua.value.trim(),number:form.elements.numero.value.trim(),neighborhood:form.elements.bairro.value.trim(),city:form.elements.cidade.value.trim(),state,complement:form.elements.complemento.value.trim(),reference:form.elements.referencia.value.trim()};}
paymentButton.addEventListener('click',async()=>{
  if(!cart.size)return;
  const name=cartForm.elements.nome.value.trim();
  if(!name){cartForm.elements.nome.setCustomValidity('Informe seu nome.');cartForm.elements.nome.reportValidity();return;}
  cartForm.elements.nome.setCustomValidity('');
  const address=getDeliveryAddress(cartForm);
  if(!address)return;
  paymentButton.disabled=true;
  paymentFeedback.textContent='Abrindo o checkout seguro…';
  try{
    const response=await fetch('/api/checkout/preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer:{name,city:address.city},address,items:[...cart.entries()].map(([id,quantity])=>({id,quantity}))})});
    const data=await response.json();
    if(!response.ok||!data.checkoutUrl)throw new Error(data.error||'Não foi possível iniciar o pagamento.');
    savePendingPayment(data.orderId,name,address,[...cart.entries()].map(([id,quantity])=>{const product=products.find(item=>item.id===id);return {id,quantity,title:product?.name||id,unitPrice:product?.price||0};}));
    window.location.assign(data.checkoutUrl);
  }catch(error){paymentFeedback.textContent=error instanceof Error?error.message:'Não foi possível iniciar o pagamento.';paymentButton.disabled=false;}
});
directPaymentButton.addEventListener('click',async()=>{
  if(!selected)return;
  const name=order.elements.nome.value.trim();
  if(!name){order.elements.nome.setCustomValidity('Informe seu nome.');order.elements.nome.reportValidity();return;}
  order.elements.nome.setCustomValidity('');
  const address=getDeliveryAddress(order);
  if(!address)return;
  const quantity=Number(order.elements.quantidade.value);
  if(!Number.isInteger(quantity)||quantity<1||quantity>999){order.elements.quantidade.reportValidity();return;}
  directPaymentButton.disabled=true;
  directPaymentFeedback.textContent='Abrindo o checkout seguro…';
  try{
    const response=await fetch('/api/checkout/preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer:{name,city:address.city},address,items:[{id:selected.id,quantity}]})});
    const data=await response.json();
    if(!response.ok||!data.checkoutUrl)throw new Error(data.error||'Não foi possível iniciar o pagamento.');
    savePendingPayment(data.orderId,name,address,[{id:selected.id,quantity,title:selected.name,unitPrice:selected.price}]);
    window.location.assign(data.checkoutUrl);
  }catch(error){directPaymentFeedback.textContent=error instanceof Error?error.message:'Não foi possível iniciar o pagamento.';directPaymentButton.disabled=false;}
});
cartForm.elements.nome.addEventListener('input',()=>cartForm.elements.nome.setCustomValidity(''));
cartForm.addEventListener('submit',event=>{event.preventDefault();if(!cart.size)return;const name=cartForm.elements.nome.value.trim();if(!name){cartForm.elements.nome.setCustomValidity('Informe seu nome.');cartForm.elements.nome.reportValidity();return;}const address=getDeliveryAddress(cartForm);if(!address)return;const lines=products.filter(product=>cart.has(product.id)).map(product=>`${cart.get(product.id)}× ${product.name} (${product.id})`);const addressLines=[`Entrega: ${address.street}, ${address.number}${address.complement?', '+address.complement:''}`,`${address.neighborhood} · ${address.city} - ${address.state}`,`CEP: ${address.cep}${address.reference?` · Referência: ${address.reference}`:''}`];openWhatsApp(['Olá, Casas Angra! Meu nome é '+name+'. Quero fazer este pedido pelo site:','',...lines,'',...addressLines,'','Podem confirmar os valores, a disponibilidade e as opções de pagamento?'].join('\n'));});
async function startCatalog(){
  try{
    const response=await fetch('/api/products');
    const remote=await response.json();
    if(response.ok&&Array.isArray(remote)&&remote.length){products=remote;cart=readCart();}
  }catch{}
  products.filter(product=>product.category==='Natal').forEach((product,index)=>document.querySelector('.holiday-grid').append(createProductCard(product,index)));
  renderCart();render();
  const paymentState=new URLSearchParams(location.search).get('payment');
  if(paymentState){
    const messages={success:'Pagamento aprovado. Obrigado pelo pedido!',pending:'Pagamento pendente. A loja confirmará a atualização em breve.',failure:'O pagamento não foi concluído. Você pode tentar novamente.'};
    const feedback=document.querySelector('.cart-feedback');feedback.textContent=messages[paymentState]||'';
    postPaymentActions.hidden=!['success','pending'].includes(paymentState);
    if(feedback.textContent)setTimeout(()=>feedback.textContent='',6000);
    history.replaceState({},'',location.pathname);
  }
}
startCatalog();
