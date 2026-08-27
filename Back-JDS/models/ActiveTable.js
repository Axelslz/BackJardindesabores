import { DataTypes } from 'sequelize';
import sequelize from '../config/db.js';

const ActiveTable = sequelize.define('ActiveTable', {
    tableName: { 
        type: DataTypes.STRING, 
        allowNull: false, 
        unique: true 
    },
    waiter: { 
        type: DataTypes.STRING, 
        allowNull: false 
    },
    cart: { 
        type: DataTypes.JSON, 
        allowNull: false 
    },
    total: {
        type: DataTypes.DECIMAL(10, 2),
        defaultValue: 0.00
    },
    status: {
        type: DataTypes.STRING,
        defaultValue: 'OCUPADA' 
    }
});

export default ActiveTable;