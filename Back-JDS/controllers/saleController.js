import Sale from '../models/Sale.js';
import SaleItem from '../models/SaleItem.js';
import Product from '../models/Product.js';
import Expense from '../models/Expense.js'; 
import CashSession from '../models/CashSession.js'; 
import sequelize from '../config/db.js';   
import { Op } from 'sequelize'; 
import ActiveTable from '../models/ActiveTable.js';

export const createSale = async (req, res) => {
    const t = await sequelize.transaction();

    try {
        const { 
            cart, articulos,
            total, 
            paymentMethod, metodoPago,
            seller, atendio,
            customer, 
            ticketNumber, folio,
            amountPaid, 
            change, 
            tip, 
            tableName, mesa
        } = req.body;

        const finalCart = articulos || cart || [];
        const finalPaymentMethod = paymentMethod || metodoPago || 'EFECTIVO';
        const finalSeller = seller || atendio || 'Cajero General';
        const finalTableName = tableName || mesa || null;
        const finalTicketNumber = ticketNumber || folio || null;

        if (!finalCart || finalCart.length === 0) {
            return res.status(400).json({ message: "El carrito de ventas está vacío." });
        }

        const newSale = await Sale.create({
            tableName: finalTableName,
            total,
            amountPaid: amountPaid !== undefined ? amountPaid : total, 
            change: change !== undefined ? change : 0,                
            paymentMethod: finalPaymentMethod, 
            seller: finalSeller,               
            ticketNumber: finalTicketNumber,  
            customerName: customer?.name || 'PÚBLICO EN GENERAL',
            customerAddress: customer?.address || null,
            customerPhone: customer?.phone || null,
            tip: tip !== undefined ? tip : 0.00 
        }, { transaction: t });

        for (const item of finalCart) {
            let realProductId = null;
            let productInDb = null;

            if (item.id) {
                realProductId = parseInt(item.id.toString().split('-')[0], 10);
                productInDb = await Product.findByPk(realProductId, { transaction: t });
                if (!productInDb) {
                    console.warn(`Advertencia: El producto ID ${realProductId} no existe en la BD. Se registrará sin vinculación.`);
                    realProductId = null; 
                }
            }

            await SaleItem.create({
                SaleId: newSale.id, 
                ProductId: realProductId, 
                productName: item.name,   
                quantity: item.quantity,
                price: item.price,
                subtotal: item.price * item.quantity
            }, { transaction: t });

            if (productInDb) {
                const categoryLower = productInDb.category ? productInDb.category.toLowerCase() : '';
                const isFoodOrSnack = ['botanas', 'alimentos', 'comida', 'buffet', 'chilaquiles', 'omelette'].includes(categoryLower);
                
                if (isFoodOrSnack) {
                    await productInDb.increment('soldCount', { by: item.quantity, transaction: t });
                } else {
                    await productInDb.decrement('stock', { by: item.quantity, transaction: t });
                }
            }
        }

        if (finalTableName) {
            await ActiveTable.destroy({
                where: { tableName: finalTableName },
                transaction: t
            });
        }

        await t.commit();
        res.status(201).json({ 
            message: 'Venta registrada y mesa liberada con éxito', 
            saleId: newSale.id, 
            ticketNumber: newSale.ticketNumber 
        });

    } catch (error) {
        await t.rollback();
        console.error("Error al registrar venta:", error);
        res.status(500).json({ message: 'Error al procesar la venta', error: error.message });
    }
};

export const saveActiveTable = async (req, res) => {
    try {
        const { tableName, waiter, cart, total } = req.body;
        
        const [table, created] = await ActiveTable.findOrCreate({
            where: { tableName },
            defaults: { waiter, cart, total: total || 0 }
        });

        if (!created) {
            table.waiter = waiter;
            table.cart = cart;
            table.total = total || 0;
            await table.save();
        }
        
        res.status(200).json({ message: 'Orden guardada en la mesa correctamente', table });
    } catch (error) {
        console.error("Error al guardar la mesa:", error);
        res.status(500).json({ message: 'Error al guardar la mesa', error: error.message });
    }
};

export const getActiveTables = async (req, res) => {
    try {
        const tables = await ActiveTable.findAll();
        res.status(200).json(tables);
    } catch (error) {
        res.status(500).json({ message: 'Error al obtener mesas activas', error: error.message });
    }
};

export const clearActiveTable = async (req, res) => {
    try {
        const { tableName } = req.params;
        await ActiveTable.destroy({ where: { tableName } });
        res.status(200).json({ message: 'Mesa liberada manualmente' });
    } catch (error) {
        res.status(500).json({ message: 'Error al limpiar la mesa', error: error.message });
    }
};

export const startCashSession = async (req, res) => {
    try {
        const { initialCash } = req.body;
        
        const activeBox = await CashSession.findOne({ where: { status: 'OPEN' } });
        if (activeBox) {
            return res.status(400).json({ message: 'Ya hay una caja activa abierta. Debes cerrarla primero.' });
        }

        const session = await CashSession.create({ initialCash, status: 'OPEN' });
        res.status(201).json({ message: 'Caja inicializada con éxito', session });
    } catch (error) {
        res.status(500).json({ message: 'Error al iniciar caja', error: error.message });
    }
};

export const getActiveCashSession = async (req, res) => {
    try {
        const activeBox = await CashSession.findOne({ where: { status: 'OPEN' } });
        if (!activeBox) return res.json(null); 

        const sales = await Sale.findAll({
            where: { createdAt: { [Op.gte]: activeBox.createdAt } }
        });

        let efectivo = 0, tarjeta = 0, transferencia = 0;
        let totalPropinas = 0, totalConsumo = 0;

        sales.forEach(sale => {
            const saleTotal = parseFloat(sale.total) || 0;
            const saleTip = parseFloat(sale.tip) || 0;
            
            totalConsumo += saleTotal;
            totalPropinas += saleTip;

            const method = sale.paymentMethod ? sale.paymentMethod.toUpperCase() : 'EFECTIVO';
            
            if (method.startsWith('SPLIT:')) {
                const parts = method.replace('SPLIT:', '').split(',');
                parts.forEach(p => {
                    const [m, amt] = p.split('=');
                    const val = parseFloat(amt) || 0;
                    if (m === 'EFECTIVO') efectivo += val;
                    else if (m === 'TARJETA') tarjeta += val;
                    else if (m === 'TRANSFERENCIA') transferencia += val;
                });
            } else {
                if (method === 'EFECTIVO' || method === 'POR COBRAR') efectivo += saleTotal; // Ajusta si "POR COBRAR" no entra en caja aún
                else if (method === 'TARJETA') tarjeta += saleTotal;
                else if (method === 'TRANSFERENCIA') transferencia += saleTotal;
            }
        });

        res.json({
            session: activeBox,
            totals: {
                initialCash: parseFloat(activeBox.initialCash),
                efectivo,
                tarjeta,
                transferencia,
                totalPropinas,
                totalConsumo,
                granTotal: efectivo + tarjeta + transferencia,
                efectivoEsperadoEnCaja: parseFloat(activeBox.initialCash) + efectivo 
            }
        });
    } catch (error) {
        res.status(500).json({ message: 'Error al obtener datos de caja', error: error.message });
    }
};

export const closeCashSession = async (req, res) => {
    try {
        const activeBox = await CashSession.findOne({ where: { status: 'OPEN' } });
        if (!activeBox) return res.status(400).json({ message: 'No hay ninguna caja abierta.' });

        activeBox.status = 'CLOSED';
        activeBox.closedAt = new Date();
        await activeBox.save();

        res.json({ message: 'Caja cerrada correctamente. Corte guardado.' });
    } catch (error) {
        res.status(500).json({ message: 'Error al cerrar caja', error: error.message });
    }
};

export const getSalesHistory = async (req, res) => {
    try {
        const sales = await Sale.findAll({
            include: [SaleItem], 
            order: [['createdAt', 'DESC']] 
        });

        const formattedSales = sales.map(sale => {
            return {
                ...sale.toJSON(),
                
                folio: sale.ticketNumber,
                mesa: sale.tableName,
                atendio: sale.seller,
                metodoPago: sale.paymentMethod,
                fecha: sale.createdAt,
                
                articulos: sale.SaleItems ? sale.SaleItems.map(item => ({
                    id: item.ProductId,
                    name: item.productName,
                    quantity: item.quantity,
                    price: item.price,
                    subtotal: item.subtotal
                })) : [],
                
                cart: sale.SaleItems ? sale.SaleItems.map(item => ({
                    id: item.ProductId,
                    name: item.productName,
                    quantity: item.quantity,
                    price: item.price,
                    subtotal: item.subtotal
                })) : []
            };
        });

        res.json(formattedSales);
    } catch (error) {
        console.error("Error al obtener historial:", error);
        res.status(500).json({ message: 'Error al obtener historial' });
    }
};

export const markSaleAsPaid = async (req, res) => {
    const { id } = req.params; 
    try {
        const sale = await Sale.findByPk(id);
        if (!sale) return res.status(404).json({ message: 'Venta no encontrada' });

        sale.paymentMethod = 'EFECTIVO';
        sale.amountPaid = sale.total; 
        
        await sale.save(); 
        res.json({ message: 'Deuda liquidada correctamente', sale });
    } catch (error) {
        console.error("Error al cobrar deuda:", error);
        res.status(500).json({ message: 'Error al actualizar la venta' });
    }
};

export const resetSystemHistory = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        await SaleItem.destroy({ where: {}, transaction: t });
        await Sale.destroy({ where: {}, transaction: t });
        await ActiveTable.destroy({ where: {}, transaction: t });
        await Expense.destroy({ where: {}, transaction: t });
        await CashSession.destroy({ where: {}, transaction: t });
        
        await t.commit();
        res.json({ message: 'Historial eliminado. Sistema en $0.00' });
    } catch (error) {
        await t.rollback();
        console.error("❌ Error CRÍTICO al reiniciar sistema:", error);
        res.status(500).json({ message: 'Error interno al reiniciar el sistema', error: error.message });
    }
};